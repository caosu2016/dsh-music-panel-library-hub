// src/folia-adapters/login/accountRules.ts
var describeLoginError = (error) => error instanceof Error ? error.message : String(error ?? "");

// folia/src/library/core/account/loginSelfCheckRules.ts
var LOGIN_SELF_CHECK_CLOCK_SKEW_LIMIT_MS = 5 * 6e4;
var errorLabel = (error) => error ? error.code ?? error.message : "error";
var resolveProxyKind = (result) => {
  if (result.hosts.some((host) => host.dns.fakeIp)) return "fake-ip";
  const system = result.proxy?.system?.trim();
  if (system && system.toUpperCase() !== "DIRECT" && !system.startsWith("unavailable")) return "system";
  const env = result.proxy?.env ?? {};
  if (env.HTTPS_PROXY || env.HTTP_PROXY || env.ALL_PROXY) return "env";
  return null;
};
var backendProblem = (result) => {
  const { backend } = result;
  if (!backend) return void 0;
  if (backend.status !== "running" && backend.status !== "remote") return backend.error ?? backend.status;
  if (backend.probe && !backend.probe.ok) return backend.probe.error?.message ?? "no response";
  return void 0;
};
var credentialStoreProblem = (result) => {
  const store = result.credentialStore;
  if (!result.keepsSignInEncrypted || !store) return null;
  if (store.backend === "basic_text") return "basic_text";
  if (store.encryptionAvailable === false) return "encryption unavailable";
  return null;
};
var isResetError = (error) => Boolean(
  error && (error.code === "ECONNRESET" || /ECONNRESET|socket hang up|disconnected before secure TLS/i.test(error.message))
);
var unreachableHost = (host) => {
  if (host.connections.length === 0 || host.connections.some((connection) => !connection.error)) return null;
  const reset = host.connections.find((connection) => connection.error?.phase === "tls" && isResetError(connection.error));
  const failed = reset ?? host.connections[0];
  return {
    kind: reset ? "tls-reset" : "upstream-unreachable",
    detail: `${host.host} ${failed.address} (IPv${failed.family}): ${errorLabel(failed.error)}`,
    proxy: null
  };
};
var resolveLoginSelfCheckVerdict = (result) => {
  const proxy = resolveProxyKind(result);
  const verdict = (kind, detail = null) => ({ kind, detail, proxy });
  const backend = backendProblem(result);
  if (backend !== void 0) {
    return verdict(result.runtime === "web" ? "remote-unreachable" : "backend-down", result.runtime === "web" ? `${result.backend?.url ?? ""} ${backend ?? ""}`.trim() : backend);
  }
  const credentialStore = credentialStoreProblem(result);
  if (credentialStore) return verdict("credential-store", credentialStore);
  const dnsFailures = result.hosts.filter((host) => host.dns.error);
  if (dnsFailures.length > 0) {
    return verdict("dns-failed", dnsFailures.map((host) => `${host.host}: ${errorLabel(host.dns.error)}`).join(", "));
  }
  for (const host of result.hosts) {
    const unreachable = unreachableHost(host);
    if (unreachable) return { ...unreachable, proxy };
  }
  for (const host of result.hosts) {
    const v4 = host.connections.find((connection) => connection.family === 4);
    const v6 = host.connections.find((connection) => connection.family === 6);
    if (v4 && !v4.error && v6?.error) {
      return verdict("ipv6-failed", `${host.host} ${v6.address}: ${errorLabel(v6.error)}${v6.error.phase ? ` at ${v6.error.phase}` : ""}`);
    }
  }
  const httpsFailure = result.hosts.find((host) => host.https?.error);
  if (httpsFailure) return verdict("https-failed", `${httpsFailure.host}: ${errorLabel(httpsFailure.https?.error)}`);
  const skewed = result.hosts.find((host) => Math.abs(host.https?.clockSkewMs ?? 0) > LOGIN_SELF_CHECK_CLOCK_SKEW_LIMIT_MS);
  if (skewed) return verdict("clock-skew", String(Math.abs(Math.round((skewed.https?.clockSkewMs ?? 0) / 6e4))));
  return verdict("network-ok");
};

// folia/src/types/onlineMusic.ts
var OnlineProviderError = class extends Error {
  constructor(code, message, providerId, cause, httpStatus, retryAfterMs) {
    super(message);
    this.code = code;
    this.providerId = providerId;
    this.cause = cause;
    this.httpStatus = httpStatus;
    this.retryAfterMs = retryAfterMs;
    this.name = "OnlineProviderError";
  }
  code;
  providerId;
  cause;
  httpStatus;
  retryAfterMs;
};

// src/folia-adapters/login/kit.ts
var isLoginRequestTimeout = () => false;

// src/folia-adapters/login/errorText.ts
var codeText = (code) => typeof code === "string" ? code : String(code ?? "");

// folia/src/services/onlineMusic/login/loginFailureCase.ts
var CASES = {
  "code-expired": { kind: "A", action: "refresh-code", details: false },
  "expired-after-scan": { kind: "A", action: "refresh-code", details: true },
  "browser-unfinished": { kind: "A", action: "sign-in-again", details: false },
  "not-authorized": { kind: "A", action: "sign-in-again", details: true },
  unreachable: { kind: "B", action: "retry", details: true },
  "no-answer": { kind: "B", action: "retry", details: true },
  refused: { kind: "C", action: "retry", details: true },
  "retry-later": { kind: "C", action: "wait-then-retry", details: true },
  // 账号登录的设备已经满了：平台拒绝，用的人在手机上退出不用的设备之后再来一次。
  "device-limit": { kind: "C", action: "retry", details: true },
  // 扫码用的 App 和选的登录方式对不上：平台拒绝，用的人换对的 App 或改选登录方式之后再来一次。
  "wrong-scan-app": { kind: "C", action: "retry", details: true },
  // 本地服务没有在跑：前一种可以在登录窗口里重启它，后一种不能，只能重来。
  "local-service-stopped": { kind: "D", action: "restart-service", details: true },
  "local-service-unavailable": { kind: "D", action: "retry", details: true },
  "cannot-listen": { kind: "D", action: "retry", details: true },
  "no-browser": { kind: "E", action: "retry", details: true },
  "browser-still-open": { kind: "E", action: "retry", details: true },
  "browser-closed-early": { kind: "E", action: "retry", details: true },
  "browser-unread": { kind: "E", action: "retry", details: true },
  "browser-not-opened": { kind: "E", action: "reopen-browser", details: true },
  "account-not-read": { kind: "F", action: "retry", details: true },
  unknown: { kind: "G", action: "retry", details: true }
};
var LOGIN_CASE_IDS = Object.keys(CASES);
var caseIdOf = (facts) => {
  if (facts.case) return facts.case;
  if (facts.step === "open") return "browser-not-opened";
  if (facts.step === "account") return "account-not-read";
  if (facts.step === "wait") return facts.inBrowser ? "browser-unfinished" : facts.scanned ? "expired-after-scan" : "code-expired";
  const status = facts.httpStatus;
  if (facts.retryAfterMs !== void 0 || status === 429) return "retry-later";
  if (status !== void 0 && status >= 500) return "unreachable";
  if (status !== void 0 && status >= 400) return "refused";
  if (facts.errorCode === "network" && status === void 0) return "unreachable";
  if (facts.code !== void 0 || facts.message !== void 0) return "refused";
  return "unknown";
};
var loginCaseOf = (facts) => {
  const id = caseIdOf(facts);
  const { kind, action, details } = CASES[id];
  const again = action === "retry" ? facts.inBrowser ? "sign-in-again" : "refresh-code" : action;
  const waits = facts.retryAfterMs !== void 0 && (again === "refresh-code" || again === "sign-in-again");
  return { id, kind, action: waits ? "wait-then-retry" : again, details };
};
var describedErrors = /* @__PURE__ */ new WeakMap();
var loginFailureFacts = (at, source = {}) => {
  const { error } = source;
  const detail = source.detail ?? (typeof error === "object" && error !== null ? describedErrors.get(error) : void 0) ?? {};
  const named = detail.case === void 0 ? isLoginRequestTimeout(error) ? "no-answer" : void 0 : Object.hasOwn(CASES, detail.case) ? detail.case : "unknown";
  const wait = detail.retryAfterMs;
  const facts = {
    ...at,
    case: named,
    code: codeText(detail.code),
    message: typeof detail.message === "string" && detail.message !== "" ? detail.message : void 0,
    httpStatus: Number.isInteger(detail.httpStatus) ? detail.httpStatus : void 0,
    upstreamCode: codeText(detail.upstreamCode),
    retryAfterMs: typeof wait === "number" && Number.isFinite(wait) && wait >= 0 ? wait : void 0,
    mainCode: codeText(detail.mainCode),
    // 共用的代号是几个固定的词；一个 mod 自己造的错可以在这里放任何东西，只收字符串和数。
    errorCode: error instanceof OnlineProviderError ? codeText(error.code) : void 0
  };
  return Object.fromEntries(Object.entries(facts).filter(([, value]) => value !== void 0));
};

// folia/src/services/onlineMusic/login/loginDiagnosticReport.ts
var builtLines = /* @__PURE__ */ new WeakMap();
var asText = (value) => {
  try {
    return String(value);
  } catch {
    return Object.prototype.toString.call(value);
  }
};
var onOneLine = (text) => (text ?? "").replace(/\s*\n\s*/g, " / ");
var formatProviderLine = (line) => (typeof line === "object" && line !== null ? builtLines.get(line) : void 0) ?? onOneLine(asText(line));
var LOGIN_TIMELINE_LIMIT = 60;
var formatDiagnosticClock = (at) => new Date(at).toISOString().slice(11, 23);
var formatDetailValue = (value) => {
  if (typeof value === "string") return /\s/.test(value) || value === "" ? JSON.stringify(value) : value;
  if (typeof value === "number" || typeof value === "boolean" || value == null) return String(value);
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
};
var formatTimelineEvent = ({ at, event, detail }) => {
  const fields = Object.entries(detail).filter(([, value]) => value !== void 0).map(([key, value]) => `${key}=${formatDetailValue(value)}`);
  return [`  ${formatDiagnosticClock(at)} ${event}`, ...fields].join(" ");
};
var formatLoginFailure = ({ case: failed, facts, at }) => [
  `case: ${failed.id} (kind ${failed.kind}) at ${formatDiagnosticClock(at)}`,
  `facts: ${Object.entries(facts).filter(([key]) => key !== "case").map(([key, value]) => `${key}=${formatDetailValue(value)}`).join(" ")}`
];
var said = (text) => onOneLine(text ?? "");
var withoutProxyPassword = (text) => text.replace(/(\/\/)[^\s/@]+@/g, "$1***@");
var formatSelfCheckError = (error) => `${error.code ?? "error"}${error.phase ? ` at ${error.phase}` : ""}: ${said(error.message)}`;
var formatSelfCheckHost = (host) => {
  const dns = host.dns.error ? `dns: ${formatSelfCheckError(host.dns.error)} (${host.dns.durationMs}ms)` : `dns: ${host.dns.durationMs}ms \u2192 ${host.dns.addresses.map((item) => `${item.address} (v${item.family})`).join(", ") || "no address"}${host.dns.fakeIp ? " [fake-ip]" : ""}`;
  const connections = host.connections.map((connection) => `v${connection.family} ${connection.address}: tcp ${connection.tcpMs ?? "-"}ms${connection.tlsMs != null ? `, tls ${connection.tlsMs}ms${connection.protocol ? ` ${connection.protocol}` : ""}` : ""}${connection.error ? ` \u2192 ${formatSelfCheckError(connection.error)}` : ""}`);
  const https = host.https ? host.https.error ? `https: ${formatSelfCheckError(host.https.error)} (${host.https.durationMs}ms)` : `https: HTTP ${host.https.httpStatus ?? "?"} in ${host.https.durationMs}ms${host.https.remote ? ` via ${host.https.remote.address} (v${host.https.remote.family})` : ""}${host.https.clockSkewMs != null ? `, clock skew ${(host.https.clockSkewMs / 1e3).toFixed(1)}s` : ""}` : "";
  return [`  ${host.host}`, ...[dns, ...connections, https].filter(Boolean).map((line) => `    ${line}`)];
};
var formatLoginSelfCheck = (selfCheck) => {
  if (!selfCheck) return ["self-check: not run"];
  if (selfCheck.status === "running") return ["self-check: still running when the report was generated"];
  if (selfCheck.status === "failed") return [`self-check: failed (${said(selfCheck.message)})`];
  const { result, verdict } = selfCheck;
  const backend = result.backend;
  const probe = backend?.probe;
  const lines = [
    `self-check: ${result.runtime}, ${result.durationMs}ms`,
    `  verdict: ${verdict.kind}${verdict.detail ? ` (${said(verdict.detail)})` : ""}${verdict.proxy ? `; proxy: ${verdict.proxy}` : ""}`
  ];
  if (backend) {
    lines.push(`  backend: ${backend.status}${backend.url ? ` ${said(backend.url)}` : backend.port ? ` 127.0.0.1:${backend.port}` : ""}${backend.error ? ` error=${JSON.stringify(said(backend.error))}` : ""}${probe ? probe.ok ? `; GET / \u2192 HTTP ${probe.httpStatus ?? "?"} in ${probe.durationMs}ms` : `; GET / \u2192 ${probe.error ? formatSelfCheckError(probe.error) : "failed"}` : ""}`);
  }
  if (result.credentialStore) {
    const store = result.credentialStore;
    lines.push(store.error ? `  credential store: error ${JSON.stringify(said(store.error))}` : `  credential store: encryption=${store.encryptionAvailable ? "yes" : "no"}${store.backend ? ` backend=${store.backend}` : ""}`);
  }
  if (result.proxy) {
    const env = Object.entries(result.proxy.env).map(([name, value]) => `${name}=${withoutProxyPassword(said(value))}`).join(" ");
    lines.push(`  proxy: env ${env || "none"}; system ${result.proxy.system ? withoutProxyPassword(said(result.proxy.system)) : "unknown"}`);
  }
  return [...lines, ...result.hosts.flatMap(formatSelfCheckHost)];
};
var formatLoginDiagnosticReport = ({
  generatedAt,
  appVersion,
  userAgent,
  build = null,
  origin = null,
  providerId,
  methodId,
  failure,
  loginFailure,
  timeline,
  selfCheck = null,
  providerLines
}) => [
  "### Folia QR login diagnostics",
  "",
  "```text",
  `generated: ${new Date(generatedAt).toISOString()}`,
  `app: ${appVersion ?? "unknown"}`,
  ...build ? [`build: ${build}`] : [],
  ...origin ? [`origin: ${origin}`] : [],
  `user agent: ${userAgent || "unknown"}`,
  `provider: ${providerId}${methodId ? ` (method ${methodId})` : ""}`,
  `failure: ${failure ?? "none"}`,
  ...loginFailure ? formatLoginFailure(loginFailure) : [],
  `QR session timeline (${timeline.length}, UTC):`,
  ...timeline.length > 0 ? timeline.map(formatTimelineEvent) : ["  (none)"],
  ...formatLoginSelfCheck(selfCheck),
  `${providerId} details:`,
  // provider 交来的不是一列（一个 mod 回了别的东西）就当它什么都没交。
  ...Array.isArray(providerLines) && providerLines.length > 0 ? providerLines.map((line) => `  ${formatProviderLine(line)}`) : ["  (none)"],
  "```"
].join("\n");

// folia/src/library/core/account/providerLoginSession.service.ts
var PROVIDER_LOGIN_POLL_INTERVAL_MS = 2e3;
var PROVIDER_LOGIN_TRANSIENT_POLL_LIMIT = 2;
var PROVIDER_LOGIN_SCANNED_LIMIT_MS = 6e4;
var SELF_CHECK_REPORT_WAIT_MS = 15e3;
var consoleProviderLoginLogger = (level, event, detail) => {
  console[level](`[ProviderLogin] ${event}`, detail);
};
var INITIAL_SNAPSHOT = Object.freeze({
  sessionId: 0,
  providerId: null,
  methodId: null,
  phase: "idle",
  inBrowser: false,
  codeImage: "",
  canReopenLoginPage: true,
  failureKind: null,
  failure: null,
  selfCheck: null
});
var sameSnapshot = (a, b) => a.sessionId === b.sessionId && a.providerId === b.providerId && a.methodId === b.methodId && a.phase === b.phase && a.inBrowser === b.inBrowser && a.codeImage === b.codeImage && a.canReopenLoginPage === b.canReopenLoginPage && a.failureKind === b.failureKind && a.failure === b.failure && a.selfCheck === b.selfCheck;
var describeErrorState = (result) => ({
  message: result.message,
  transient: result.transient,
  httpStatus: result.failure?.httpStatus,
  retryAfterMs: result.failure?.retryAfterMs
});
var askSafely = (ask) => {
  try {
    return ask();
  } catch {
    return false;
  }
};
var createProviderLoginSession = (deps) => {
  const { auth, clock, diagnostics, onConfirmed } = deps;
  const log = deps.log ?? consoleProviderLoginLogger;
  const listeners = /* @__PURE__ */ new Set();
  let snapshot = INITIAL_SNAPSHOT;
  let generation = 0;
  let timeline = [];
  let meta = {
    providerId: null,
    methodId: null,
    startedAt: 0
  };
  let checkTimer = null;
  let ttlTimer = null;
  let scannedTimer = null;
  let activeSession = null;
  let currentRound = null;
  let pendingCreate = null;
  let pendingSelfCheck = null;
  let lastLoggedPhase = "idle";
  let disposed = false;
  const update = (patch) => {
    const next = { ...snapshot, ...patch };
    if (sameSnapshot(snapshot, next)) return;
    snapshot = next;
    for (const listener of [...listeners]) listener();
  };
  const schedule = (callback, ms) => ({ handle: clock.setTimeout(callback, ms) });
  const clearTimer = (timer) => {
    if (timer) clock.clearTimeout(timer.handle);
    return null;
  };
  const clearRoundTimers = () => {
    checkTimer = clearTimer(checkTimer);
    ttlTimer = clearTimer(ttlTimer);
    scannedTimer = clearTimer(scannedTimer);
  };
  const isCurrent = (round) => round.sessionId === generation;
  const note = (event, detail = {}, level = "info") => {
    const at = clock.now();
    const entry = { at, event, detail: { ...detail, elapsedMs: at - meta.startedAt } };
    timeline = [...timeline, entry].slice(-LOGIN_TIMELINE_LIMIT);
    log(level, event, { providerId: meta.providerId, ...entry.detail });
  };
  const failureAt = (round, step, source) => {
    const facts = loginFailureFacts({ step, inBrowser: round.inBrowser, scanned: round.scanned }, source);
    return { case: loginCaseOf(facts), facts, at: clock.now() };
  };
  const releaseSession = (session) => {
    if (!session) return;
    const logCancelError = (error) => {
      log("warn", "cancel:error", { providerId: session.providerId, ...describeLoginError(error) });
    };
    try {
      void Promise.resolve(auth.cancelLogin(session.providerId, session.key)).catch(logCancelError);
    } catch (error) {
      logCancelError(error);
    }
  };
  const stop = () => {
    generation += 1;
    clearRoundTimers();
    auth.dropRequestLimits();
    releaseSession(activeSession);
    activeSession = null;
    if (currentRound) currentRound.awaiting = false;
    if (snapshot.failure?.facts.step === "open") update({ failure: null });
  };
  const runSelfCheck = (sessionId, providerId) => {
    if (!askSafely(() => auth.canRunLoginSelfCheck(providerId))) return;
    update({ selfCheck: { status: "running" } });
    note("self-check:start");
    const done = (async () => {
      let selfCheck;
      try {
        const result = await auth.runLoginSelfCheck(providerId);
        if (snapshot.sessionId !== sessionId) return;
        if (!result) {
          selfCheck = null;
          note("self-check", { result: "nothing to check" });
        } else {
          const verdict = resolveLoginSelfCheckVerdict(result);
          selfCheck = { status: "done", result, verdict };
          note("self-check", {
            verdict: verdict.kind,
            detail: verdict.detail ?? void 0,
            proxy: verdict.proxy ?? void 0,
            durationMs: result.durationMs
          }, verdict.kind === "network-ok" ? "info" : "warn");
        }
      } catch (error) {
        if (snapshot.sessionId !== sessionId) return;
        const described = describeLoginError(error);
        selfCheck = { status: "failed", message: String(described.message ?? described.name) };
        note("self-check:error", described, "warn");
      }
      update({ selfCheck });
    })();
    pendingSelfCheck = { sessionId, done };
  };
  const fail = (round, phase, failureKind, failure) => {
    clearRoundTimers();
    round.awaiting = false;
    update({ phase, failureKind, failure });
    if (failureKind !== null) runSelfCheck(round.sessionId, round.providerId);
  };
  const expire = (round, source) => {
    note("state", { state: "expired", source, scanned: round.scanned, polls: round.polls });
    stop();
    fail(round, "expired", round.scanned ? "expired-after-scan" : null, failureAt(round, "wait"));
  };
  const confirm = async (round) => {
    clearRoundTimers();
    round.awaiting = false;
    activeSession = null;
    update({ phase: "confirmed", failure: null, failureKind: null });
    let completed;
    try {
      completed = onConfirmed ? await onConfirmed({ sessionId: round.sessionId, providerId: round.providerId, methodId: round.methodId ?? null }) : void 0;
    } catch (error) {
      if (!isCurrent(round)) return;
      note("check:error", { polls: round.polls, scanned: round.scanned, ...describeLoginError(error) }, "warn");
      fail(round, "error", "check-error", failureAt(round, "account", { error }));
      return;
    }
    if (!isCurrent(round)) return;
    note("complete", { completed: completed !== false }, completed === false ? "warn" : "info");
    if (completed === false) fail(round, "error", "account-refresh-failed", failureAt(round, "account"));
  };
  const scheduleNextPoll = (round, key) => {
    checkTimer = schedule(() => {
      void poll(round, key);
    }, PROVIDER_LOGIN_POLL_INTERVAL_MS);
  };
  const handlePollResult = async (round, key, result) => {
    if (result.state === "error" && result.transient && round.transientFailures < PROVIDER_LOGIN_TRANSIENT_POLL_LIMIT) {
      round.transientFailures += 1;
      note("poll:retry", { polls: round.polls, attempt: round.transientFailures, ...describeErrorState(result) }, "warn");
      scheduleNextPoll(round, key);
      return;
    }
    round.transientFailures = 0;
    if (result.state === "scanned") round.scanned = true;
    if (lastLoggedPhase !== result.state) {
      lastLoggedPhase = result.state;
      note("state", {
        state: result.state,
        polls: round.polls,
        ...result.state === "error" ? describeErrorState(result) : {}
      }, result.state === "error" ? "warn" : "info");
    }
    switch (result.state) {
      case "waiting":
      case "scanned":
        update({ phase: result.state });
        if (result.state === "scanned" && scannedTimer === null) {
          scannedTimer = schedule(() => {
            scannedTimer = null;
            if (isCurrent(round)) expire(round, "scanned");
          }, PROVIDER_LOGIN_SCANNED_LIMIT_MS);
        } else if (result.state === "waiting") {
          scannedTimer = clearTimer(scannedTimer);
        }
        scheduleNextPoll(round, key);
        return;
      case "confirmed":
        await confirm(round);
        return;
      case "expired":
        fail(round, "expired", round.scanned ? "expired-after-scan" : null, failureAt(round, "wait", { detail: result.failure }));
        return;
      case "error":
        fail(round, "error", "check-error", failureAt(round, "check", { detail: result.failure }));
        return;
    }
  };
  const poll = async (round, key) => {
    if (!isCurrent(round)) return;
    let result;
    try {
      round.polls += 1;
      result = await auth.checkLogin(round.providerId, key);
    } catch (error) {
      if (!isCurrent(round)) return;
      note("check:error", { polls: round.polls, scanned: round.scanned, ...describeLoginError(error) }, "warn");
      fail(round, "error", "check-error", failureAt(round, "check", { error }));
      return;
    }
    if (!isCurrent(round)) return;
    await handlePollResult(round, key, result);
  };
  const armTtl = (round) => {
    const ttlMs = auth.getLoginTtlMs(round.providerId);
    if (ttlMs === null) return;
    ttlTimer = schedule(() => {
      ttlTimer = null;
      if (isCurrent(round)) expire(round, "ttl");
    }, ttlMs);
  };
  const noteOpenPageFailure = (round, error) => {
    if (!isCurrent(round)) {
      log("warn", "open-page:error (an earlier sign-in)", { providerId: round.providerId, ...describeLoginError(error) });
      return;
    }
    note("open-page:error", describeLoginError(error), "warn");
    if (round.awaiting && !snapshot.failure) update({ failure: failureAt(round, "open", { error }) });
  };
  const requestStart = (round) => {
    const request = Promise.resolve(auth.startLogin(round.providerId, round.methodId));
    const settledRequest = request.then(() => void 0, () => void 0);
    pendingCreate = settledRequest;
    void settledRequest.then(() => {
      if (pendingCreate === settledRequest) pendingCreate = null;
    });
    return request;
  };
  const run = async (round) => {
    note("start", { methodId: round.methodId });
    if (!askSafely(() => Boolean(auth.getProviderCapabilities(round.providerId).auth))) {
      update({ phase: "error", failure: failureAt(round, "start") });
      return;
    }
    let started;
    try {
      if (pendingCreate) {
        await pendingCreate;
        if (!isCurrent(round)) return;
      }
      started = await requestStart(round);
    } catch (error) {
      if (!isCurrent(round)) return;
      note("start:error", describeLoginError(error), "warn");
      fail(round, "error", "start-error", failureAt(round, "start", { error }));
      return;
    }
    if (!isCurrent(round)) {
      releaseSession({ providerId: round.providerId, key: started.key });
      return;
    }
    activeSession = { providerId: round.providerId, key: started.key };
    round.awaiting = true;
    const opensItself = askSafely(() => auth.opensLoginPageItself(round.providerId, started.key));
    update({ codeImage: started.imageUrl, phase: "waiting", canReopenLoginPage: !opensItself });
    lastLoggedPhase = "waiting";
    note("ready");
    if (round.inBrowser && !opensItself) {
      void Promise.resolve().then(() => auth.openLoginPage(round.providerId, started.key)).catch((error) => noteOpenPageFailure(round, error));
    }
    armTtl(round);
    scheduleNextPoll(round, started.key);
  };
  const start = (providerId, methodId) => {
    if (disposed) return { sessionId: snapshot.sessionId, settled: Promise.resolve() };
    stop();
    const sessionId = generation;
    const inBrowser = askSafely(() => auth.confirmsLoginInBrowser(providerId));
    timeline = [];
    meta = { providerId, methodId: methodId ?? null, startedAt: clock.now() };
    lastLoggedPhase = "loading";
    pendingSelfCheck = null;
    update({
      sessionId,
      providerId,
      methodId: methodId ?? null,
      phase: "loading",
      inBrowser,
      codeImage: "",
      canReopenLoginPage: true,
      failureKind: null,
      failure: null,
      selfCheck: null
    });
    const round = {
      sessionId,
      providerId,
      methodId,
      inBrowser,
      scanned: false,
      polls: 0,
      transientFailures: 0,
      awaiting: false
    };
    currentRound = round;
    return { sessionId, settled: run(round) };
  };
  const openLoginPage = async () => {
    const session = activeSession;
    const round = currentRound;
    if (!session || !round || !round.inBrowser || !isCurrent(round)) return false;
    try {
      await auth.openLoginPage(session.providerId, session.key);
    } catch (error) {
      noteOpenPageFailure(round, error);
      return false;
    }
    if (isCurrent(round) && snapshot.failure?.facts.step === "open") update({ failure: null });
    return true;
  };
  const waitForSelfCheck = async () => {
    const pending = pendingSelfCheck;
    if (!pending || pending.sessionId !== snapshot.sessionId) return;
    let timer = null;
    await Promise.race([
      pending.done,
      new Promise((resolve) => {
        timer = schedule(resolve, SELF_CHECK_REPORT_WAIT_MS);
      })
    ]);
    clearTimer(timer);
  };
  const buildDiagnosticReport = async () => {
    const { providerId, methodId } = meta;
    if (providerId === null) return null;
    await waitForSelfCheck();
    return formatLoginDiagnosticReport({
      generatedAt: clock.now(),
      appVersion: diagnostics.appVersion,
      userAgent: diagnostics.userAgent,
      build: diagnostics.build ?? null,
      origin: diagnostics.origin ?? null,
      providerId,
      methodId,
      failure: snapshot.failureKind,
      loginFailure: snapshot.failure,
      timeline,
      selfCheck: snapshot.selfCheck,
      providerLines: await auth.getLoginDiagnostics(providerId)
    });
  };
  return {
    getSnapshot: () => snapshot,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    start,
    stop,
    openLoginPage,
    buildDiagnosticReport,
    dispose: () => {
      stop();
      disposed = true;
      listeners.clear();
    }
  };
};
export {
  PROVIDER_LOGIN_POLL_INTERVAL_MS,
  PROVIDER_LOGIN_SCANNED_LIMIT_MS,
  PROVIDER_LOGIN_TRANSIENT_POLL_LIMIT,
  createProviderLoginSession
};
