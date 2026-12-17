---------------------------- MODULE SharedStorage ----------------------------
(* Bounded model of cold installation and conditional publication for one
   key and one tag shared by two independent sessions. No notifications.
   Stamp starts adoption. Encoding can suspend. Save compares both the
   key revision and the tag epoch after encoding, publishes a
   revision and writes either a value carrying that revision or a tombstone.
   Expire may only know the tag. Install rechecks a pending cold read.
   The split control delays just the payload until Flush. The CAS control
   lets two writers consume the same revision. Only accepted writes touch
   memory. The proposed tag check spans encoding. The late stamp control
   models conditional adoption at 073be0a2. The original epoch is a history
   variable for the invariant, never an input to the decision. *)
EXTENDS Integers

CONSTANTS
  Caches,              \* the caches over the storage
  MaxExpires,          \* bound on expiries of the tag
  MaxWrites,           \* bound on writes of the key
  CompareVersion, AtomicPublication, StampBeforeEncoding,
  ChecksTagsAtInstall  \* the fix: Install checks the tags' epochs too

NoRecord == [stamp |-> -1, ver |-> -1]
Empty == [st |-> "idle", origin |-> 0, stamp |-> 0, base |-> 0, erase |-> FALSE]

VARIABLES
  ep,        \* the storage: the tag's expiry epoch
  ver,       \* the storage: the key's version
  rec,       \* the storage: the key's record, [stamp, ver], or NoRecord
  mem,       \* each cache: whether memory holds the key
  rd,        \* each cache's read: [st ("idle" or "opened"), saved, touched]
  wr,        \* prepared write or pending payload
  expected,  \* bytes belonging to the last accepted decision
  stale,     \* a writer consumed a revision that had already moved
  borrowed,  \* accepted a response begun before a relevant tag expiry
  expires,   \* expiries so far
  writes,    \* writes so far
  old        \* a read was answered with a record from before an expiry that had ended

vars == <<ep, ver, rec, mem, rd, wr, expires, writes, old, expected, stale, borrowed>>

Record == [stamp : Nat, ver : Nat]

TypeOK ==
  /\ ep \in Nat /\ ver \in Nat
  /\ rec \in Record \cup {NoRecord}
  /\ mem \in [Caches -> BOOLEAN]
  /\ rd \in [Caches -> [st : {"idle", "opened"}, saved : Record \cup {NoRecord}, touched : BOOLEAN]]
  /\ wr \in [Caches -> [st : {"idle","encoding","ready","saving"}, origin : Nat, stamp : Nat, base : Nat, erase : BOOLEAN]]
  /\ expected \in Record \cup {NoRecord} /\ stale \in BOOLEAN
  /\ old \in BOOLEAN /\ borrowed \in BOOLEAN

Idle == [st |-> "idle", saved |-> NoRecord, touched |-> FALSE]

\* A reload, or another tab, left a record that is current.
Init ==
  /\ ep = 0 /\ ver = 0
  /\ rec = [stamp |-> 0, ver |-> 0]
  /\ mem = [c \in Caches |-> FALSE]
  /\ rd = [c \in Caches |-> Idle]
  /\ wr = [c \in Caches |-> Empty]
  /\ expected = rec /\ stale = FALSE
  /\ expires = 0 /\ writes = 0
  /\ old = FALSE /\ borrowed = FALSE

\* This cache touched the key or its tag: a read it has open will ask again.
Touch(c) == rd' = [rd EXCEPT ![c].touched = (rd[c].st = "opened")]

\* `fromStore`: the record, if its stamps and its version are the storage's now.
Open(c) ==
  /\ rd[c].st = "idle" /\ ~mem[c]
  /\ rec # NoRecord /\ rec.stamp = ep /\ rec.ver = ver
  /\ rd' = [rd EXCEPT ![c] = [st |-> "opened", saved |-> rec, touched |-> FALSE]]
  /\ UNCHANGED <<ep, ver, rec, mem, wr, expires, writes, old, expected, stale, borrowed>>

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
  /\ UNCHANGED <<ep, ver, rec, wr, expires, writes, expected, stale, borrowed>>

Stamp(c) ==
  /\ writes < MaxWrites /\ wr[c].st = "idle"
  /\ writes' = writes + 1
  /\ \E erase \in BOOLEAN :
       wr' = [wr EXCEPT ![c] = [st |-> "encoding", origin |-> ep, stamp |-> ep, base |-> ver, erase |-> erase]]
  /\ UNCHANGED <<ep, ver, rec, mem, rd, expires, old, expected, stale, borrowed>>

Encoded(c) ==
  /\ wr[c].st = "encoding"
  /\ wr' = [wr EXCEPT ![c].st = "ready",
                       ![c].stamp = IF StampBeforeEncoding THEN @ ELSE ep]
  /\ UNCHANGED <<ep, ver, rec, mem, rd, expires, writes, old, expected, stale, borrowed>>

Payload(w, revision) == IF w.erase THEN NoRecord ELSE [stamp |-> w.stamp, ver |-> revision]

Save(c) ==
  /\ wr[c].st = "ready"
  /\ IF wr[c].stamp = ep /\ (~CompareVersion \/ wr[c].base = ver)
     THEN /\ ver' = ver + 1
          /\ stale' = (stale \/ wr[c].base # ver)
          /\ borrowed' = (borrowed \/ wr[c].origin # ep)
          /\ expected' = Payload(wr[c], ver + 1)
          /\ mem' = [mem EXCEPT ![c] = ~wr[c].erase]
          /\ Touch(c)
          /\ IF AtomicPublication
             THEN /\ rec' = expected'
                  /\ wr' = [wr EXCEPT ![c] = Empty]
             ELSE /\ wr' = [wr EXCEPT ![c].st = "saving", ![c].base = ver + 1]
                  /\ UNCHANGED rec
     ELSE /\ wr' = [wr EXCEPT ![c] = Empty]
          /\ UNCHANGED <<ver, rec, expected, stale, mem, rd, borrowed>>
  /\ UNCHANGED <<ep, expires, writes, old>>

Flush(c) ==
  /\ wr[c].st = "saving"
  /\ rec' = Payload(wr[c], wr[c].base)
  /\ wr' = [wr EXCEPT ![c] = Empty]
  /\ UNCHANGED <<ep, ver, expected, stale, mem, rd, expires, writes, old, borrowed>>

\* `expireLocked` of the tag: the epoch, and what this cache knows to be tagged with it.
Expire(c) ==
  /\ expires < MaxExpires
  /\ expires' = expires + 1
  /\ ep' = ep + 1
  /\ IF mem[c]
     THEN /\ ver' = ver + 1
          /\ rec' = NoRecord /\ expected' = NoRecord
          /\ mem' = [mem EXCEPT ![c] = FALSE]
     ELSE UNCHANGED <<ver, rec, mem, expected>>
  /\ Touch(c)
  /\ UNCHANGED <<wr, writes, old, stale, borrowed>>

Forget(c) ==
  /\ mem[c]
  /\ mem' = [mem EXCEPT ![c] = FALSE]
  /\ UNCHANGED <<ep, ver, rec, rd, wr, expires, writes, old, expected, stale, borrowed>>

Next == \E c \in Caches : Open(c) \/ Install(c) \/ Stamp(c) \/ Encoded(c) \/ Save(c) \/ Flush(c) \/ Expire(c) \/ Forget(c)

Spec == Init /\ [][Next]_vars

\* ---- The promise ----

StoredIsCurrent == ~old
SingleConsumer == ~stale
NoBorrowedEpoch == ~borrowed
\* Rejecting every conditional adoption is not a solution.
AcceptsUnchanged ==
  \A c \in Caches :
    [][(Save(c) /\ wr[c].origin = ep /\ wr[c].base = ver) => ver' = ver + 1]_vars
\* Even after every delayed operation finishes the split implementation
\* can restore deleted bytes or discard a newer successful write.
PayloadMatches == (\A c \in Caches : wr[c].st # "saving") => rec = expected
=============================================================================
