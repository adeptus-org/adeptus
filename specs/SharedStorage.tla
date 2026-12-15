---------------------------- MODULE SharedStorage ----------------------------
(* Two caches over one storage (two tabs over one localStorage, two isolates over
   one KV): what one reads back of a key another expired
   (packages/adeptus/src/cache/session/Lookups.ts, `fromStorage` and `install`;
   Durable.ts, `fromStore`; Expiry.ts, `expireLocked`; Writes.ts, `write`).

   One key K with one tag T. The storage keeps, apart from one another:
   - the tag's expiry epoch (`adeptus:expiry:T`), moved by every expiry of T;
   - the key's version (`adeptus:version:K`), moved by every write of K, and by an
     expiry that knows K (one whose cache holds K, so `matching` finds it);
   - the key's record (`adeptus:K`): its value, its version, and the epochs of its
     tags when it was made (`epochs`, the write's `epochsOf`). An expiry that knows
     K removes it (`unstore`); one that does not leaves it, and the epoch alone says
     it is old.

   Each cache, in the order the code does it:
   - Open: a read memory does not answer (nothing held) asks the storage
     (`fromStore`): the record, if its tags' epochs and its version are the
     storage's now; else the read loads from the network (not modelled: a write
     is its answer landing).
   - Install: under the key's commit lock, the record is put in memory and the
     read answered with it (`source: "stored"`), if memory still holds nothing and
     nothing in this cache touched the key or its tag since the read asked; else
     the read asks again (`Lookup.Again`).
   - Stamp, then Save: a write of K takes its tags' epochs, then writes its
     version, memory and the record, stamped with those epochs.
   - Expire: an expiry of T, as one step (its storage writes run uninterruptibly,
     the epoch first): the epoch moves; if this cache knows K, K's version moves,
     its record is removed and memory lets it go.
   - Forget: memory lets K go (another tab moved its version, `Heard`; eviction).

   ChecksTagsAtInstall says whether the fix is in (in the code as another change
   makes it): Install checks the record against the tags' epochs as well as its
   version, in the same step as it installs it. Before it, Install checked the
   version alone, and an expiry of the tag in another cache, which does not know
   the key, moves only the epoch: the record checked current at Open is installed
   after the expiry ended. The model takes the fix's check and the install as one
   step, as the storage's word at that moment.

   Left out: other keys and the records they were built from (`reads`, checked by
   `storedReadsCurrent` as the version is), freshness times, a read memory answers
   (what a cache held before another expired the tag is let go of by `Heard` only
   when the key's version moved: the promise is of what the storage gives).

   The promise:
   - StoredIsCurrent: once an expiry of the tag has ended, no read is answered
     with a record the storage kept from before it, whether that read started
     before the expiry or after it.

   Run:  everystate specs/SharedStorage.tla                                             (the fix: passes)
         everystate -config specs/SharedStorage_before_install.cfg specs/SharedStorage.tla (before the fix: fails)
   Read against adeptus at 4e64cea6. *)
EXTENDS Integers

CONSTANTS
  Caches,              \* the caches over the storage
  MaxExpires,          \* bound on expiries of the tag
  MaxWrites,           \* bound on writes of the key
  ChecksTagsAtInstall  \* the fix: Install checks the tags' epochs too

NoRecord == [stamp |-> -1, ver |-> -1]
NoStamp == -1

VARIABLES
  ep,        \* the storage: the tag's expiry epoch
  ver,       \* the storage: the key's version
  rec,       \* the storage: the key's record, [stamp, ver], or NoRecord
  mem,       \* each cache: whether memory holds the key
  rd,        \* each cache's read: [st ("idle" or "opened"), saved, touched]
  wr,        \* each cache's write: the epoch it stamped, or NoStamp
  expires,   \* expiries so far
  writes,    \* writes so far
  old        \* a read was answered with a record from before an expiry that had ended

vars == <<ep, ver, rec, mem, rd, wr, expires, writes, old>>

Record == [stamp : Nat, ver : Nat]

TypeOK ==
  /\ ep \in Nat /\ ver \in Nat
  /\ rec \in Record \cup {NoRecord}
  /\ mem \in [Caches -> BOOLEAN]
  /\ rd \in [Caches -> [st : {"idle", "opened"}, saved : Record \cup {NoRecord}, touched : BOOLEAN]]
  /\ wr \in [Caches -> Nat \cup {NoStamp}]
  /\ old \in BOOLEAN

Idle == [st |-> "idle", saved |-> NoRecord, touched |-> FALSE]

\* A reload, or another tab, left a record that is current.
Init ==
  /\ ep = 0 /\ ver = 0
  /\ rec = [stamp |-> 0, ver |-> 0]
  /\ mem = [c \in Caches |-> FALSE]
  /\ rd = [c \in Caches |-> Idle]
  /\ wr = [c \in Caches |-> NoStamp]
  /\ expires = 0 /\ writes = 0
  /\ old = FALSE

\* This cache touched the key or its tag: a read it has open will ask again.
Touch(c) == rd' = [rd EXCEPT ![c].touched = (rd[c].st = "opened")]

\* `fromStore`: the record, if its stamps and its version are the storage's now.
Open(c) ==
  /\ rd[c].st = "idle" /\ ~mem[c]
  /\ rec # NoRecord /\ rec.stamp = ep /\ rec.ver = ver
  /\ rd' = [rd EXCEPT ![c] = [st |-> "opened", saved |-> rec, touched |-> FALSE]]
  /\ UNCHANGED <<ep, ver, rec, mem, wr, expires, writes, old>>

\* `install`, under the key's commit lock: rechecked, put in memory, and answered.
Install(c) ==
  /\ rd[c].st = "opened"
  /\ LET saved == rd[c].saved
         current == ver = saved.ver /\ (~ChecksTagsAtInstall \/ ep = saved.stamp)
     IN IF current /\ ~mem[c] /\ ~rd[c].touched
        THEN /\ mem' = [mem EXCEPT ![c] = TRUE]
             /\ old' = (old \/ saved.stamp < ep)
        ELSE UNCHANGED <<mem, old>>
  /\ rd' = [rd EXCEPT ![c] = Idle]
  /\ UNCHANGED <<ep, ver, rec, wr, expires, writes>>

\* `write`: the tags' epochs first (`epochsOf`), then the version, memory and the record.
Stamp(c) ==
  /\ writes < MaxWrites /\ wr[c] = NoStamp
  /\ writes' = writes + 1
  /\ wr' = [wr EXCEPT ![c] = ep]
  /\ UNCHANGED <<ep, ver, rec, mem, rd, expires, old>>

Save(c) ==
  /\ wr[c] # NoStamp
  /\ ver' = ver + 1
  /\ rec' = [stamp |-> wr[c], ver |-> ver + 1]
  /\ mem' = [mem EXCEPT ![c] = TRUE]
  /\ wr' = [wr EXCEPT ![c] = NoStamp]
  /\ Touch(c)
  /\ UNCHANGED <<ep, expires, writes, old>>

\* `expireLocked` of the tag: the epoch, and what this cache knows to be tagged with it.
Expire(c) ==
  /\ expires < MaxExpires
  /\ expires' = expires + 1
  /\ ep' = ep + 1
  /\ IF mem[c]
     THEN /\ ver' = ver + 1
          /\ rec' = NoRecord
          /\ mem' = [mem EXCEPT ![c] = FALSE]
     ELSE UNCHANGED <<ver, rec, mem>>
  /\ Touch(c)
  /\ UNCHANGED <<wr, writes, old>>

Forget(c) ==
  /\ mem[c]
  /\ mem' = [mem EXCEPT ![c] = FALSE]
  /\ UNCHANGED <<ep, ver, rec, rd, wr, expires, writes, old>>

Next == \E c \in Caches : Open(c) \/ Install(c) \/ Stamp(c) \/ Save(c) \/ Expire(c) \/ Forget(c)

Spec == Init /\ [][Next]_vars

\* ---- The promise ----

StoredIsCurrent == ~old
=============================================================================
