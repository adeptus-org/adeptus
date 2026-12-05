import { Cause, Effect, Exit, Result, Schema, SchemaIssue } from "effect";

type Values = Readonly<Record<string, unknown>>;

export interface LoadContext<Params extends Values = Values> {
  readonly params: Params;
  readonly url: URL;
  readonly signal: AbortSignal;
}

type ErrorPlacement = "source" | "destination";

interface RouteMeta {
  readonly id: string;
  readonly onLoadError?: ErrorPlacement | ((error: unknown) => ErrorPlacement);
  readonly enter?: string;
  readonly exit?: string;
}

interface RouteOptions<Params extends Values, Data> extends RouteMeta {
  readonly load: (context: LoadContext<Params>) => Effect.Effect<Data, unknown>;
}

export class InvalidRouteParams extends Error {
  readonly _tag = "InvalidRouteParams";
  constructor(readonly path: string, readonly fields: readonly string[]) {
    super(`La URL no es válida. Revisa ${fields.length === 1 ? "el parámetro" : "los parámetros"} ${fields.join(", ")}.`);
    this.name = "InvalidRouteParams";
  }
}

type SegmentField = Schema.ConstraintCodec<unknown, string> & {
  readonly "~encoded.optionality": "required";
  readonly "~type.optionality": "required";
};

interface ParamsSchema extends Schema.ConstraintCodec<Values, Readonly<Record<string, string>>> {
  readonly fields: Readonly<Record<string, SegmentField>>;
}

type ParamName<Part extends string> = Part extends `:${infer Key}` ? Key : never;
type PathKeys<Path extends string> = Path extends `${infer First}/${infer Rest}`
  ? ParamName<First> | PathKeys<Rest> : ParamName<Path>;
type CheckKeys<Path extends string, S extends ParamsSchema> =
  [Exclude<PathKeys<Path>, keyof S["fields"]> | Exclude<keyof S["fields"], PathKeys<Path>>] extends [never] ? unknown : never;
type WithParams<Path extends string, S extends ParamsSchema, Data> = RouteOptions<S["Type"], Data> & {
  readonly params: S & CheckKeys<NoInfer<Path>, NoInfer<S>>;
};
type WithoutParams<Path extends string, Data> = RouteOptions<{}, Data> & {
  readonly params?: never;
} & ([PathKeys<NoInfer<Path>>] extends [never] ? unknown : never);

const runLoader = Symbol("runRouteLoader");

export interface RouteDefinition extends RouteMeta {
  readonly path: string;
  readonly params?: ParamsSchema;
  readonly [runLoader]: (context: LoadContext) => Effect.Effect<unknown, unknown>;
}

type Href<Params extends Values> = [keyof Params] extends [never]
  ? () => string
  : <Input extends Params>(params: Input & Record<Exclude<keyof Input, keyof Params>, never>) => string;

type Decoded<S extends ParamsSchema | undefined> = S extends ParamsSchema ? S["Type"] : {};
type DefinedRoute<Path extends string, S extends ParamsSchema | undefined, Data> =
  RouteDefinition & RouteOptions<Decoded<S>, Data> & {
    readonly path: Path;
    readonly params: S;
    readonly href: Href<Decoded<S>>;
  };

function define<const Path extends string, const S extends ParamsSchema, Data>(
  path: Path, options: WithParams<Path, S, Data>
): DefinedRoute<Path, S, Data>;
function define<const Path extends string, Data>(path: Path, options: WithoutParams<Path, Data>): DefinedRoute<Path, undefined, Data>;
function define<const Path extends string, const S extends ParamsSchema, Data>(
  spec: { readonly path: Path } & WithParams<Path, S, Data>
): DefinedRoute<Path, S, Data>;
function define<const Path extends string, Data>(spec: { readonly path: Path } & WithoutParams<Path, Data>): DefinedRoute<Path, undefined, Data>;
function define(
  input: string | (RouteOptions<never, unknown> & { path: string; params?: ParamsSchema }),
  options?: RouteOptions<never, unknown> & { params?: ParamsSchema }
) {
  const spec = typeof input === "string" ? { ...options!, path: input } : input;
  return {
    ...spec,
    params: spec.params,
    // match() validated the input with this route's decoder. Only the internal
    // dispatcher crosses the boundary between routes with heterogeneous params.
    [runLoader]: (context: LoadContext) => spec.load(context as LoadContext<never>),
    href(params: Values = {}): string {
      if (!spec.params) return spec.path;
      const encoded = Schema.encodeSync(spec.params)(params);
      return spec.path.split("/").map((part) => {
        if (!part.startsWith(":")) return part;
        const key = part.slice(1);
        const value = encoded[key];
        if (!value || value === "." || value === "..") throw new InvalidRouteParams(spec.path, [key]);
        return encodeURIComponent(value);
      }).join("/");
    }
  };
}

export const Route = { define };

export interface Screen {
  readonly href: string;
  readonly routeId: string;
  readonly params: Values;
  readonly errorKind: "invalid-params" | "not-found" | "load" | null;
  readonly retryable: boolean;
  readonly status: "loading" | "ready" | "error";
  readonly data: unknown;
  readonly error: string | null;
}

interface Intent {
  readonly href: string;
  readonly key: string;
}

export interface RouterSnapshot {
  readonly current: Screen;
  readonly pending: Intent | null;
  readonly transport: "navigation" | "history";
  readonly restored: boolean;
  readonly view: unknown;
}

export interface RouterLink {
  readonly href: string;
  readonly status: "idle" | "loading" | "error";
  readonly error: string | null;
  retry(): Promise<void>;
}

interface EntrySnapshot {
  readonly version: 2;
  readonly href: string;
  readonly routeId: string;
  readonly status: "ready" | "error";
  readonly data: unknown;
  readonly error: string | null;
  readonly view: unknown;
}

const stateKey = "effect-router-demo";

function address(url: URL): string {
  return url.pathname + url.search + url.hash;
}

function segments(path: string): string[] {
  return path.split("/").filter(Boolean);
}

function selectRoute(routes: readonly RouteDefinition[], pathname: string) {
  const actual = segments(pathname);
  for (const route of routes) {
    const parts = segments(route.path);
    if (parts.length === actual.length && parts.every((part, i) => part.startsWith(":") || part === actual[i])) {
      return { route, actual, parts };
    }
  }
  return null;
}

const formatIssues = SchemaIssue.makeFormatterStandardSchemaV1();

function match(routes: readonly RouteDefinition[], url: URL) {
  const selected = selectRoute(routes, url.pathname);
  if (!selected) return null;
  const { route, actual, parts } = selected;
  const raw: Record<string, string> = Object.create(null);
  const malformed: string[] = [];
  for (const [i, part] of parts.entries()) {
    if (!part.startsWith(":")) continue;
    const key = part.slice(1);
    try { raw[key] = decodeURIComponent(actual[i]); }
    catch { malformed.push(key); }
  }
  if (malformed.length) return { route, params: {}, invalid: new InvalidRouteParams(route.path, malformed) };
  if (!route.params) return { route, params: raw, invalid: null };
  const decoded = Schema.decodeUnknownResult(route.params, { errors: "all" })(raw);
  if (Result.isSuccess(decoded)) return { route, params: decoded.success, invalid: null };
  const fields = formatIssues(decoded.failure.issue).issues.map((issue) => issue.path?.[0]);
  const keys = [...new Set(fields.filter((field): field is string => typeof field === "string"))];
  const invalid = new InvalidRouteParams(route.path, keys.length ? keys : Object.keys(route.params.fields));
  return { route, params: {}, invalid };
}

function displayError(error: unknown): string {
  if (typeof error === "string") return error;
  if (error instanceof Error) return error.message || error.name;
  if (typeof error === "object" && error !== null && "message" in error) return String(error.message);
  return String(error ?? "No se pudo cargar la página.");
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null ? value as Record<string, unknown> : {};
}

function readEntry(raw: unknown, href: string, routeId: string): EntrySnapshot | null {
  const value = asRecord(asRecord(raw)[stateKey]);
  if (value.version !== 2 || value.href !== href || value.routeId !== routeId) return null;
  if (value.status === "ready" && value.error === null && "data" in value) return value as unknown as EntrySnapshot;
  if (value.status === "error" && typeof value.error === "string") return value as unknown as EntrySnapshot;
  return null;
}

function make({ routes }: { readonly routes: readonly RouteDefinition[] }) {
  const browserNavigation = window.navigation?.currentEntry ? window.navigation : null;
  const ownNavigation = {};
  const listeners = new Set<() => void>();
  let running: AbortController | null = null;
  let failedLink: (Intent & { message: string }) | null = null;
  let started: Promise<void> | null = null;
  let activeTransition: ViewTransition | null = null;
  let browserAnimated = false;

  function screenFor(url: URL, found = match(routes, url)): Screen {
    const errorKind = !found ? "not-found" : found.invalid ? "invalid-params" : null;
    return {
      href: address(url), routeId: found?.route.id ?? "", params: found?.params ?? {}, errorKind, retryable: false,
      status: errorKind ? "error" : "loading", data: null, error: !found ? "Página no encontrada." : found.invalid?.message ?? null
    };
  }

  let state: RouterSnapshot = {
    current: screenFor(new URL(location.href)), pending: null,
    transport: browserNavigation ? "navigation" : "history", restored: false, view: null
  };

  function publish(patch: Partial<RouterSnapshot>): void {
    state = { ...state, ...patch };
    for (const listener of listeners) listener();
  }

  function begin(): AbortController {
    running?.abort();
    activeTransition?.skipTransition();
    const controller = new AbortController();
    running = controller;
    failedLink = null;
    return controller;
  }

  function historyState(): unknown {
    return browserNavigation ? browserNavigation.currentEntry?.getState() : history.state;
  }

  // Save only a settled screen. An unsupported payload can still be visited and
  // reconstructed by its loader on the next traversal.
  function entryFor(screen: Screen, view: unknown): EntrySnapshot | null {
    if (screen.status === "loading" || screen.errorKind === "invalid-params" || screen.errorKind === "not-found") return null;
    const entry: EntrySnapshot = {
      version: 2, href: screen.href, routeId: screen.routeId, status: screen.status,
      data: screen.data, error: screen.error, view
    };
    try {
      return structuredClone(entry);
    } catch {
      return null;
    }
  }

  function saveCurrent(): void {
    if (state.current.href !== address(new URL(location.href))) return;
    const entry = entryFor(state.current, state.view);
    const next = { ...asRecord(historyState()), [stateKey]: entry };
    try {
      if (browserNavigation) browserNavigation.updateCurrentEntry({ state: next });
      else history.replaceState(next, "");
    } catch {
      // The browser may limit entry storage. The URL remains sufficient for a cold load.
    }
  }

  async function load(url: URL, found: NonNullable<ReturnType<typeof match>>, signal: AbortSignal) {
    const exit = await Effect.runPromiseExit(
      Effect.suspend(() => found.route[runLoader]({ params: found.params, url, signal })),
      { signal }
    );
    if (Exit.isSuccess(exit)) return { ok: true as const, data: exit.value };
    return { ok: false as const, error: Cause.squash(exit.cause) };
  }

  async function transitionTo(target: Screen, update: () => Promise<void> | void, skip = false): Promise<void> {
    const origin = state.current;
    const exit = routes.find((route) => route.id === origin.routeId)?.exit;
    const enter = routes.find((route) => route.id === target.routeId)?.enter;
    const types = [exit, enter].filter((type): type is string => Boolean(type));
    if (skip || origin.href === target.href || !types.length || document.hidden ||
        typeof document.startViewTransition !== "function" || !window.ViewTransition ||
        !("types" in ViewTransition.prototype) || matchMedia("(prefers-reduced-motion: reduce)").matches) {
      await update();
      return;
    }
    const transition = document.startViewTransition({ types, update });
    activeTransition = transition;
    void transition.ready.catch(() => undefined);
    void transition.finished.then(
      () => { if (activeTransition === transition) activeTransition = null; },
      () => { if (activeTransition === transition) activeTransition = null; }
    );
    await transition.updateCallbackDone;
  }

  async function activateCurrent(allowRestore: boolean, skipTransition = false): Promise<void> {
    const controller = begin();
    const url = new URL(location.href);
    const found = match(routes, url);
    const base = screenFor(url, found);
    const entry = allowRestore && !base.errorKind ? readEntry(historyState(), base.href, base.routeId) : null;
    if (entry) {
      const current: Screen = { ...base, status: entry.status, data: entry.data, error: entry.error,
        errorKind: entry.status === "error" ? "load" : null, retryable: entry.status === "error" };
      await transitionTo(current, () => {
        if (controller.signal.aborted) return;
        publish({ current, pending: null, view: entry.view, restored: true });
      }, skipTransition);
      return;
    }
    publish({ current: base, pending: null, view: null, restored: false });
    if (!found || found.invalid) return;
    const result = await load(url, found, controller.signal);
    if (controller.signal.aborted) return;
    const current: Screen = result.ok
      ? { ...base, status: "ready", data: result.data }
      : { ...base, status: "error", errorKind: "load", retryable: true, error: displayError(result.error) };
    publish({ current });
    saveCurrent();
  }

  async function navigate(raw: string, key?: string): Promise<void> {
    const url = new URL(raw, location.href);
    const found = url.origin === location.origin && match(routes, url);
    if (!found) throw new Error("El destino no corresponde a una ruta de la aplicación.");
    const href = address(url);
    if (href === address(new URL(location.href))) {
      await activateCurrent(false);
      return;
    }
    const controller = begin();
    const intent = { href, key: key ?? href };
    const base = screenFor(url, found);
    let current = base;
    if (!found.invalid) {
      publish({ pending: intent });
      const result = await load(url, found, controller.signal);
      if (controller.signal.aborted) return;
      if (result.ok) {
        current = { ...base, status: "ready", data: result.data };
      } else {
        const placement = found.route.onLoadError ?? "source";
        if ((typeof placement === "function" ? placement(result.error) : placement) === "source") {
          failedLink = { ...intent, message: displayError(result.error) };
          publish({ pending: null });
          return;
        }
        current = { ...base, status: "error", errorKind: "load", retryable: true, error: displayError(result.error) };
      }
    }

    // Both transports commit only after the loader has produced a screen.
    // Only the browser adds entries and discards the old forward branch.
    const entry = { [stateKey]: entryFor(current, null) };
    try {
      await transitionTo(current, async () => {
        if (controller.signal.aborted) return;
        if (browserNavigation) {
          const move = browserNavigation.navigate(href, { history: "push", state: entry, info: ownNavigation });
          void move.finished?.catch(() => undefined);
          await move.committed;
        } else {
          history.pushState(entry, "", href);
        }
        if (!controller.signal.aborted) publish({ current, pending: null, view: null, restored: false });
      });
    } catch (error) {
      if (controller.signal.aborted) return;
      failedLink = { ...intent, message: displayError(error) };
      publish({ pending: null });
    }
  }

  function link(raw: string, key?: string): RouterLink {
    const href = address(new URL(raw, location.href));
    const linkKey = key ?? href;
    const same = (intent: Intent | null): boolean => intent?.href === href && intent.key === linkKey;
    const error = same(failedLink) ? failedLink!.message : null;
    return {
      href, status: same(state.pending) ? "loading" : error !== null ? "error" : "idle",
      error, retry: () => navigate(href, linkKey)
    };
  }

  function click(event: MouseEvent): void {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const anchor = event.composedPath().find((node) => node instanceof HTMLAnchorElement);
    if (!(anchor instanceof HTMLAnchorElement) || !anchor.hasAttribute("href") || anchor.hasAttribute("download")) return;
    const target = anchor.target || document.querySelector("base[target]")?.getAttribute("target");
    if (target && target.toLowerCase() !== "_self") return;
    const url = new URL(anchor.href);
    if (url.origin !== location.origin || !selectRoute(routes, url.pathname)) return;
    if (url.pathname === location.pathname && url.search === location.search && (url.hash || location.hash)) return;
    event.preventDefault();
    void navigate(address(url), anchor.dataset.routerLink);
  }

  function onNavigate(event: NavigateEvent): void {
    if (event.info === ownNavigation && event.canIntercept) {
      event.intercept({ focusReset: "manual", scroll: "manual" });
      return;
    }
    // A browser gesture also supersedes a loader started by a link.
    browserAnimated = event.hasUAVisualTransition;
    running?.abort();
    if (state.pending) publish({ pending: null });
  }

  function onEntryChange(event: NavigationCurrentEntryChangeEvent): void {
    if (event.navigationType === "traverse") void activateCurrent(true, browserAnimated);
  }

  function onPop(event: PopStateEvent): void { void activateCurrent(true, event.hasUAVisualTransition); }
  function onShow(event: PageTransitionEvent): void { if (event.persisted) void activateCurrent(true); }

  function start(): Promise<void> {
    if (started) return started;
    document.addEventListener("click", click);
    if (browserNavigation) {
      browserNavigation.addEventListener("navigate", onNavigate);
      browserNavigation.addEventListener("currententrychange", onEntryChange);
    } else {
      window.addEventListener("popstate", onPop);
    }
    window.addEventListener("pageshow", onShow);
    started = activateCurrent(true);
    return started;
  }

  function stop(): void {
    running?.abort();
    document.removeEventListener("click", click);
    browserNavigation?.removeEventListener("navigate", onNavigate);
    browserNavigation?.removeEventListener("currententrychange", onEntryChange);
    window.removeEventListener("popstate", onPop);
    window.removeEventListener("pageshow", onShow);
    started = null;
  }

  return {
    start, stop, navigate, link,
    retry: () => state.current.retryable ? activateCurrent(false) : Promise.resolve(),
    getSnapshot: (): RouterSnapshot => state,
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    updateEntry(view: unknown): void {
      state = { ...state, view };
      saveCurrent();
    }
  };
}

export const Router = { make };
