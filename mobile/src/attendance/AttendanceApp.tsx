/**
 * Confi-D attendance mode: the whole app for an attendee's phone.
 *
 * An attendee has no pharmacy access at all; this mode talks only to
 * `/api/attendance/*`, the one part of the server Tailscale Funnel publishes,
 * so their phone needs no Tailscale. The server judges every check-in again --
 * what this screen says about distance and overtime is a courtesy.
 *
 * A check-in or check-out that cannot reach the server is kept on the phone
 * and sent when it can, dated by the phone's monotonic clock; the server marks
 * it as sent late for the owner.
 */
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { AttendanceError, AttendanceStatus, SessionInfo } from "@/lib/attendance/contract";
import { hasKey, translator, type Locale } from "../i18n";
import { native } from "../native";
import { normaliseServerUrl, Unreachable } from "../lib/api";
import { randomId } from "../lib/id";
import { Alert, Bar, Spinner } from "../ui/components";
import { AppContext, type AppContextValue } from "../ui/context";
import { Icon } from "../ui/icons";
import * as api from "./api";
import { ensureLocationPermission, readLocation } from "./location";
import {
  canAskEarly,
  checkRequest,
  earlyMinutes,
  hoursText,
  lateMinutes,
  queued,
  settledBy,
  where,
  type Reading,
} from "./logic";
import { readAttendance, updateAttendance, writeAttendance, type AttendanceFile } from "./store";

const REFRESH_EVERY_MS = 60_000;

type Approved = Extract<AttendanceStatus, { status: "approved" }>;

/** The server's refusal as a sentence. */
type T = ReturnType<typeof translator>;

function refusalText(t: T, error: AttendanceError | null): string {
  if (!error) return t("att.error.unreachable");
  const key = `att.error.${error.error}`;
  const vars = {
    minutes: error.minutes ?? 0,
    distance: Math.round(error.distanceM ?? 0),
    accuracy: Math.round(error.accuracyM ?? 0),
    radius: Math.round(error.radiusM ?? 0),
  };
  return hasKey(key) ? t(key, vars) : t("common.error");
}

function clock(iso: string | number, locale: "id" | "en", timezone: string): string {
  return new Intl.DateTimeFormat(locale === "id" ? "id-ID" : "en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: timezone,
  }).format(new Date(iso));
}

function dayLabel(workDate: string, locale: "id" | "en"): string {
  // A calendar date, written out: never a numeric date.
  const [y, m, d] = workDate.split("-").map(Number);
  return new Intl.DateTimeFormat(locale === "id" ? "id-ID" : "en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(y, m - 1, d)));
}

export function AttendanceApp({ base, onLeave }: { base: AppContextValue; onLeave: () => void }) {
  const [file, setFile] = useState<AttendanceFile | null>(() => readAttendance());
  const [reachable, setReachable] = useState<boolean | null>(null);
  const [notice, setNotice] = useState<{ tone: "ok" | "warning" | "critical"; text: string } | null>(null);
  const locale: Locale = (file?.last?.status === "approved" ? file.last.user.locale : null) ?? "id";
  const t = useMemo(() => translator(locale), [locale]);

  const save = useCallback((change: (f: AttendanceFile) => AttendanceFile) => {
    const next = updateAttendance(change);
    setFile(next);
    return next;
  }, []);

  /** Sends what is waiting, oldest first; stops at the first one the server cannot be reached for. */
  const flushing = useRef(false);
  const flush = useCallback(async () => {
    const current = readAttendance();
    if (!current?.deviceToken || current.queue.length === 0 || flushing.current) return;
    flushing.current = true;
    try {
      for (const item of current.queue) {
        try {
          await api.postCheck(
            current.serverUrl,
            current.deviceToken,
            item.kind,
            checkRequest(item, native().elapsedRealtime(), native().bootCount()),
          );
        } catch (error) {
          if (error instanceof Unreachable) return;
          const refusal = api.attendanceError(error);
          if (refusal && !settledBy(refusal.error)) return;
          setNotice({ tone: "critical", text: `${t("att.queue.refused")} ${refusalText(t, refusal)}` });
        }
        save((f) => ({ ...f, queue: f.queue.filter((q) => q.clientId !== item.clientId) }));
      }
    } finally {
      flushing.current = false;
    }
  }, [save, t]);

  const refresh = useCallback(async () => {
    const current = readAttendance();
    if (!current?.deviceToken) return;
    await flush();
    try {
      const status = await api.me(current.serverUrl, current.deviceToken);
      setReachable(true);
      save((f) => ({ ...f, last: status, device: status.device }));
    } catch (error) {
      if (error instanceof Unreachable) {
        setReachable(false);
        return;
      }
      setReachable(true);
      const refusal = api.attendanceError(error);
      // The account was suspended or the phone's token withdrawn: sign in again.
      if (refusal?.error === "unauthorized") save((f) => ({ ...f, deviceToken: null, last: null, device: null }));
    }
  }, [flush, save]);

  useEffect(() => {
    native().ready();
    const first = setTimeout(() => void refresh(), 0);
    const timer = setInterval(() => void refresh(), REFRESH_EVERY_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [refresh]);

  // The on-shift service runs exactly while the server says a stretch is open.
  const last = file?.last ?? null;
  useEffect(() => {
    if (!file?.deviceToken || !last) return;
    const onShift = last.status === "approved" && last.open !== null;
    if (onShift && last.status === "approved") {
      native().startDuty(
        JSON.stringify({
          server: file.serverUrl,
          token: file.deviceToken,
          pingMinutes: last.clinic.pingMinutes,
          title: t("att.duty.title"),
          text: t("att.duty.text", { clinic: last.clinic.name }),
        }),
      );
    } else if (native().dutyRunning()) {
      native().stopDuty();
    }
  }, [file?.deviceToken, file?.serverUrl, last, t]);

  const value: AppContextValue = { ...base, t: t as AppContextValue["t"], locale };

  let screen;
  if (!file || !file.deviceToken) {
    screen = (
      <SignIn
        file={file}
        onDone={(f) => {
          setFile(f);
          void refresh();
        }}
        onLeave={onLeave}
      />
    );
  } else if (!last) {
    screen = (
      <Waiting
        file={file}
        reachable={reachable}
        onRetry={() => void refresh()}
        onSignOut={() => save((f) => ({ ...f, deviceToken: null, last: null }))}
      />
    );
  } else if (last.status !== "approved") {
    screen = (
      <DeviceGate
        file={file}
        status={last}
        onRefresh={() => void refresh()}
        onSignOut={() => save((f) => ({ ...f, deviceToken: null, last: null, device: null }))}
      />
    );
  } else if (last.user.mustChangePassword) {
    screen = <PasswordScreen file={file} forced onDone={() => void refresh()} />;
  } else if (!file.consent[last.user.id]) {
    screen = (
      <Consent
        status={last}
        onAccept={() => save((f) => ({ ...f, consent: { ...f.consent, [last.user.id]: new Date().toISOString() } }))}
      />
    );
  } else {
    screen = (
      <Home
        file={file}
        status={last}
        reachable={reachable}
        notice={notice}
        setNotice={setNotice}
        save={save}
        refresh={refresh}
        onSignOut={() => {
          if (file.queue.length > 0) {
            setNotice({ tone: "warning", text: t("att.signOutBlocked", { n: file.queue.length }) });
            return;
          }
          native().stopDuty();
          save((f) => ({ ...f, deviceToken: null, last: null, device: null }));
        }}
      />
    );
  }
  return <AppContext.Provider value={value}>{screen}</AppContext.Provider>;
}

/** The signed-in attendee's language; Indonesian before anyone has signed in. */
function useT() {
  return useContext(AppContext)?.t ?? translator("id");
}

// ---------------------------------------------------------------- sign in

function SignIn({
  file,
  onDone,
  onLeave,
}: {
  file: AttendanceFile | null;
  onDone: (f: AttendanceFile) => void;
  onLeave: () => void;
}) {
  const t = useT();
  const [server, setServer] = useState(file?.serverUrl ?? "");
  const [checked, setChecked] = useState<{ url: string; name: string } | null>(
    file ? { url: file.serverUrl, name: file.businessName ?? "" } : null,
  );
  const [deviceName, setDeviceName] = useState(file?.deviceName ?? "");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function check(): Promise<{ url: string; name: string } | null> {
    setError(null);
    const url = normaliseServerUrl(server);
    if (!url) {
      setError(t("att.setup.invalidUrl"));
      return null;
    }
    if (checked && checked.url === url) return checked;
    const answer = await api.pingAttendance(url, 8_000);
    if (!answer) {
      setChecked(null);
      setError(t("att.setup.notFound"));
      return null;
    }
    const found = { url, name: answer.businessName.trim() || new URL(url).host };
    setServer(url);
    setChecked(found);
    return found;
  }

  async function submit() {
    if (busy) return;
    setBusy(true);
    try {
      const target = await check();
      if (!target) return;
      if (!deviceName.trim()) {
        setError(t("att.setup.deviceNameRequired"));
        return;
      }
      if (!username.trim() || !password) {
        setError(t("att.setup.credentialsRequired"));
        return;
      }
      const installId = file && file.serverUrl === target.url ? file.installId : (file?.installId ?? randomId());
      try {
        const response = await api.signIn(target.url, {
          installId,
          deviceName: deviceName.trim(),
          model: native().deviceModel(),
          hardwareId: native().hardwareId() ?? "",
          username: username.trim(),
          password,
          appVersion: native().appVersion(),
        });
        native().setServerOrigin(target.url);
        const next: AttendanceFile = {
          installId,
          serverUrl: target.url,
          businessName: target.name,
          deviceName: deviceName.trim(),
          deviceToken: response.deviceToken,
          device: response.device,
          last: null,
          consent: file?.consent ?? {},
          queue: file && file.serverUrl === target.url ? file.queue : [],
        };
        writeAttendance(next);
        onDone(next);
      } catch (e) {
        setError(e instanceof Unreachable ? t("att.error.unreachable") : refusalText(t, api.attendanceError(e)));
      }
    } finally {
      setBusy(false);
    }
  }

  const verified = checked !== null && checked.url === normaliseServerUrl(server);

  return (
    <div className="screen">
      <Bar title={t("att.name")} status={false} />
      <main>
        <div className="brand-head">
          <div className="brand-mark">
            <Icon name="clock" size={34} />
          </div>
          <h2 style={{ margin: "12px 0 4px" }}>{t("att.setup.title")}</h2>
          <p className="lead">{t("att.setup.intro")}</p>
        </div>

        <div className="card">
          <label htmlFor="att-server">{t("att.setup.server")}</label>
          <input
            id="att-server"
            inputMode="url"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            value={server}
            onChange={(e) => {
              setServer(e.target.value);
              setChecked(null);
            }}
            onBlur={() => void (server.trim() ? check() : undefined)}
            placeholder="https://…ts.net:8443"
          />
          {verified && checked?.name ? (
            <Alert tone="ok">{t("att.setup.found", { name: checked.name })}</Alert>
          ) : (
            <p className="hint">{t("att.setup.serverHint")}</p>
          )}

          <label htmlFor="att-device">{t("att.setup.deviceName")}</label>
          <input
            id="att-device"
            value={deviceName}
            maxLength={60}
            onChange={(e) => setDeviceName(e.target.value)}
            placeholder={t("att.setup.deviceNameHint")}
          />

          <label htmlFor="att-user">{t("att.setup.username")}</label>
          <input
            id="att-user"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            autoComplete="username"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
          />
          <label htmlFor="att-pass">{t("att.setup.password")}</label>
          <input
            id="att-pass"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && void submit()}
          />
        </div>

        {error ? <Alert tone="critical">{error}</Alert> : null}
        <button className="primary block big" onClick={() => void submit()} disabled={busy}>
          {busy ? <Spinner /> : null}
          {t("att.setup.signIn")}
        </button>
        <p className="hint center">{t("att.setup.approvalNote")}</p>
        <button className="block" style={{ marginTop: 18 }} onClick={onLeave}>
          {t("att.setup.notAttendee")}
        </button>
      </main>
    </div>
  );
}

// ---------------------------------------------------------------- device

function DeviceCard({ file }: { file: AttendanceFile }) {
  const t = useT();
  const device = file.device;
  const rows: Array<[string, string]> = [
    [t("att.device.name"), device?.name ?? file.deviceName],
    [t("att.device.code"), device?.code ?? "—"],
    [t("att.device.model"), device?.model || native().deviceModel() || "—"],
    [t("att.device.hardwareId"), device?.hardwareId || native().hardwareId() || "—"],
    [t("att.device.installId"), file.installId],
  ];
  return (
    <div className="card">
      {rows.map(([label, value]) => (
        <div key={label} className="att-kv">
          <span className="muted">{label}</span>
          <strong className="mono">{value}</strong>
        </div>
      ))}
    </div>
  );
}

function Waiting({
  file,
  reachable,
  onRetry,
  onSignOut,
}: {
  file: AttendanceFile;
  reachable: boolean | null;
  onRetry: () => void;
  onSignOut: () => void;
}) {
  const t = useT();
  return (
    <div className="screen">
      <Bar title={t("att.name")} status={false} />
      <main>
        {reachable === false ? (
          <Alert tone="warning">{t("att.error.unreachable")}</Alert>
        ) : (
          <p className="lead row">
            <Spinner /> {t("common.loading")}
          </p>
        )}
        <DeviceCard file={file} />
        <button className="primary block big" onClick={onRetry}>
          <Icon name="refresh" /> {t("common.retry")}
        </button>
        <button className="block" style={{ marginTop: 10 }} onClick={onSignOut}>
          {t("common.signOut")}
        </button>
      </main>
    </div>
  );
}

function DeviceGate({
  file,
  status,
  onRefresh,
  onSignOut,
}: {
  file: AttendanceFile;
  status: Exclude<AttendanceStatus, Approved>;
  onRefresh: () => void;
  onSignOut: () => void;
}) {
  const t = useT();
  const pending = status.status === "pending";
  return (
    <div className="screen">
      <Bar title={t("att.name")} status={false} />
      <main>
        <h2 style={{ margin: "8px 0 6px" }}>
          {pending ? t("att.gate.pendingTitle") : status.status === "rejected" ? t("att.gate.rejectedTitle") : t("att.gate.revokedTitle")}
        </h2>
        <p className="lead">{pending ? t("att.gate.pendingBody") : t("att.gate.refusedBody")}</p>
        {status.note ? <Alert tone="notice">{t("att.gate.note", { note: status.note })}</Alert> : null}
        <div className="section-title">{t("att.device.title")}</div>
        <DeviceCard file={file} />
        <p className="hint">{t("att.device.help")}</p>
        {pending ? (
          <button className="primary block big" onClick={onRefresh} style={{ marginTop: 14 }}>
            <Icon name="refresh" /> {t("att.gate.check")}
          </button>
        ) : null}
        <button className={pending ? "block" : "primary block big"} style={{ marginTop: 10 }} onClick={onSignOut}>
          {pending ? t("common.signOut") : t("att.gate.signInAgain")}
        </button>
      </main>
    </div>
  );
}

// ---------------------------------------------------------------- consent

function Consent({ status, onAccept }: { status: Approved; onAccept: () => void }) {
  const t = useT();
  const [read, setRead] = useState(false);
  return (
    <div className="screen">
      <Bar title={t("att.consent.title")} status={false} />
      <main>
        <div className="brand-head">
          <div className="brand-mark">
            <Icon name="globe" size={34} />
          </div>
        </div>
        <p className="lead">{t("att.consent.intro", { name: status.user.fullName })}</p>
        <div className="card att-points">
          <p>{t("att.consent.when", { clinic: status.clinic.name, radius: status.clinic.radiusM })}</p>
          <p>{t("att.consent.pings", { minutes: status.clinic.pingMinutes })}</p>
          <p>{t("att.consent.notification")}</p>
          <p>{t("att.consent.offShift")}</p>
          <p>{t("att.consent.who")}</p>
          <p>{t("att.consent.flags", { minutes: status.clinic.pingMinutes })}</p>
        </div>
        <label className="att-tick">
          <input type="checkbox" checked={read} onChange={(e) => setRead(e.target.checked)} />
          <span>{t("att.consent.tick")}</span>
        </label>
        <button className="primary block big" disabled={!read} onClick={onAccept}>
          {t("att.consent.accept")}
        </button>
      </main>
    </div>
  );
}

// ---------------------------------------------------------------- password

function PasswordScreen({ file, forced, onDone }: { file: AttendanceFile; forced: boolean; onDone: () => void }) {
  const t = useT();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [again, setAgain] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  async function submit() {
    setError(null);
    if (next !== again) {
      setError(t("att.password.mismatch"));
      return;
    }
    setBusy(true);
    try {
      await api.changePassword(file.serverUrl, file.deviceToken ?? "", { current, next });
      setDone(true);
      onDone();
    } catch (e) {
      setError(e instanceof Unreachable ? t("att.error.unreachable") : refusalText(t, api.attendanceError(e)));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={forced ? "screen" : ""}>
      {forced ? <Bar title={t("att.password.title")} status={false} /> : null}
      <main>
        {forced ? <p className="lead">{t("att.password.forced")}</p> : null}
        <div className="card">
          <label htmlFor="pw-current">{t("att.password.current")}</label>
          <input id="pw-current" type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} />
          <label htmlFor="pw-next">{t("att.password.next")}</label>
          <input id="pw-next" type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} />
          <label htmlFor="pw-again">{t("att.password.again")}</label>
          <input id="pw-again" type="password" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} />
          <p className="hint">{t("att.password.rules")}</p>
        </div>
        {error ? <Alert tone="critical">{error}</Alert> : null}
        {done ? <Alert tone="ok">{t("att.password.done")}</Alert> : null}
        <button className="primary block big" disabled={busy || !current || !next} onClick={() => void submit()}>
          {busy ? <Spinner /> : null}
          {t("att.password.save")}
        </button>
      </main>
    </div>
  );
}

// ---------------------------------------------------------------- home

type Notice = { tone: "ok" | "warning" | "critical"; text: string } | null;

function Home({
  file,
  status,
  reachable,
  notice,
  setNotice,
  save,
  refresh,
  onSignOut,
}: {
  file: AttendanceFile;
  status: Approved;
  reachable: boolean | null;
  notice: Notice;
  setNotice: (n: Notice) => void;
  save: (change: (f: AttendanceFile) => AttendanceFile) => AttendanceFile | null;
  refresh: () => Promise<void>;
  onSignOut: () => void;
}) {
  const t = useT();
  const locale = status.user.locale;
  const zone = status.clinic.timezone;
  const [sheet, setSheet] = useState<"in" | "out" | null>(null);
  const [view, setView] = useState<"home" | "password" | "device">("home");
  const [askingEarly, setAskingEarly] = useState(false);
  const [earlyReason, setEarlyReason] = useState("");
  const [busy, setBusy] = useState(false);

  // A check-in waiting on the phone counts as checked in, for what the screen offers.
  const waitingIn = file.queue.filter((q) => q.kind === "in").length;
  const waitingOut = file.queue.filter((q) => q.kind === "out").length;
  const checkedIn = status.open !== null ? waitingOut === 0 : waitingIn > waitingOut;

  async function sendEarly() {
    if (!earlyReason.trim()) return;
    setBusy(true);
    try {
      await api.askEarlyOvertime(file.serverUrl, file.deviceToken ?? "", earlyReason.trim());
      setAskingEarly(false);
      setEarlyReason("");
      setNotice({ tone: "ok", text: t("att.overtime.sent") });
      await refresh();
    } catch (e) {
      setNotice({ tone: "critical", text: e instanceof Unreachable ? t("att.error.unreachable") : refusalText(t, api.attendanceError(e)) });
    } finally {
      setBusy(false);
    }
  }

  if (view === "password") {
    return (
      <div className="screen">
        <Bar title={t("att.password.title")} status={false} onBack={() => setView("home")} />
        <PasswordScreen file={file} forced={false} onDone={() => void refresh()} />
      </div>
    );
  }
  if (view === "device") {
    return (
      <div className="screen">
        <Bar title={t("att.device.title")} status={false} onBack={() => setView("home")} />
        <main>
          <DeviceCard file={file} />
          <p className="hint">{t("att.device.help")}</p>
          <div className="section-title">{t("att.consent.title")}</div>
          <div className="card att-points">
            <p>{t("att.consent.pings", { minutes: status.clinic.pingMinutes })}</p>
            <p>{t("att.consent.offShift")}</p>
            {file.consent[status.user.id] != null ? (
              <p className="muted small-text">
                {t("att.consent.acceptedAt", { when: new Date(file.consent[status.user.id]).toLocaleString(locale === "id" ? "id-ID" : "en-GB") })}
              </p>
            ) : null}
          </div>
          <button className="block" onClick={() => setView("password")}>
            <Icon name="lock" /> {t("att.password.title")}
          </button>
          <button className="block" style={{ marginTop: 10 }} onClick={onSignOut}>
            <Icon name="logout" /> {t("common.signOut")}
          </button>
        </main>
      </div>
    );
  }

  const open = status.open;
  const shift = status.shift;

  return (
    <div className="screen">
      <Bar title={status.clinic.name} sub={status.user.fullName} status={false}>
        <span className="pill" role="status">
          <span className={`dot ${reachable === false ? "offline" : "online"}`} />
          {reachable === false ? t("status.offline") : t("status.online")}
        </span>
        <button className="icon-btn" aria-label={t("common.settings")} onClick={() => setView("device")}>
          <Icon name="settings" size={22} />
        </button>
      </Bar>
      <main>
        {notice ? (
          <div onClick={() => setNotice(null)}>
            <Alert tone={notice.tone}>{notice.text}</Alert>
          </div>
        ) : null}
        {file.queue.length > 0 ? <Alert tone="warning">{t("att.queue.waiting", { n: file.queue.length })}</Alert> : null}

        <div className="card att-today">
          <div className="muted small-text">{t("att.today.shift")}</div>
          <div className="att-big">
            {shift ? `${clock(shift.start, locale, zone)} – ${clock(shift.end, locale, zone)}` : t("att.today.noShift")}
          </div>
          {open ? (
            <>
              <div className="att-state on">
                <Icon name="checkCircle" size={18} />
                {t("att.today.inSince", { time: clock(open.checkInAt, locale, zone) })}
              </div>
              {open.lateMinutes > 0 ? <div className="att-late">{t("att.today.late", { n: open.lateMinutes })}</div> : null}
              <div className="muted small-text">
                {t("att.today.worked", { time: hoursText(open.workedMinutes, t("att.hourMark")) })}
              </div>
            </>
          ) : checkedIn ? (
            <div className="att-state on">
              <Icon name="clock" size={18} />
              {t("att.today.inWaiting")}
            </div>
          ) : (
            <div className="att-state">{t("att.today.notIn")}</div>
          )}
        </div>

        {open && canAskEarly(open, status.clinic) ? (
          askingEarly ? (
            <div className="card">
              <label htmlFor="early-reason">{t("att.overtime.earlyReason")}</label>
              <textarea id="early-reason" className="att-reason" value={earlyReason} maxLength={500} onChange={(e) => setEarlyReason(e.target.value)} />
              <button className="primary block" disabled={busy || !earlyReason.trim()} onClick={() => void sendEarly()}>
                {busy ? <Spinner /> : null}
                {t("att.overtime.send")}
              </button>
            </div>
          ) : (
            <button className="soft block" style={{ marginBottom: 12 }} onClick={() => setAskingEarly(true)}>
              <Icon name="clock" /> {t("att.overtime.askEarly")}
            </button>
          )
        ) : null}

        <button className={`primary block big att-main ${checkedIn ? "out" : ""}`} onClick={() => setSheet(checkedIn ? "out" : "in")}>
          <Icon name={checkedIn ? "logout" : "check"} size={24} />
          {checkedIn ? t("att.checkOut") : t("att.checkIn")}
        </button>

        {open && open.overtime.length > 0 ? (
          <>
            <div className="section-title">{t("att.overtime.title")}</div>
            {open.overtime.map((o) => (
              <div key={o.kind} className="list-row">
                <div className="body">
                  <div className="title">
                    {t(`att.overtime.kind.${o.kind}` as "att.overtime.kind.early")} · {hoursText(o.minutes, t("att.hourMark"))}
                  </div>
                  <div className="meta">
                    <span>{t(`att.overtime.status.${o.status}` as "att.overtime.status.pending")}</span>
                    <span>{o.reason}</span>
                  </div>
                </div>
              </div>
            ))}
          </>
        ) : null}

        <div className="section-title">{t("att.recent.title")}</div>
        {status.recent.length === 0 ? <p className="hint">{t("att.recent.none")}</p> : null}
        {status.recent.map((s) => (
          <RecentRow key={s.id} session={s} locale={locale} zone={zone} />
        ))}
      </main>

      {sheet ? (
        <CheckSheet
          kind={sheet}
          file={file}
          status={status}
          onClose={() => setSheet(null)}
          onDone={(text, tone) => {
            setSheet(null);
            setNotice({ tone, text });
            void refresh();
          }}
          save={save}
        />
      ) : null}
    </div>
  );
}

function RecentRow({ session, locale, zone }: { session: SessionInfo; locale: Locale; zone: string }) {
  const t = useT();
  const pending = session.overtime.filter((o) => o.status === "pending").length;
  return (
    <div className="list-row">
      <div className="body">
        <div className="title">{dayLabel(session.workDate, locale)}</div>
        <div className="meta">
          <span className="num">
            {clock(session.checkInAt, locale, zone)} – {session.checkOutAt ? clock(session.checkOutAt, locale, zone) : "…"}
          </span>
          <span>{hoursText(session.workedMinutes, t("att.hourMark"))}</span>
          {session.lateMinutes > 0 ? <span className="att-late">{t("att.today.late", { n: session.lateMinutes })}</span> : null}
          {pending > 0 ? <span>{t("att.recent.pendingOvertime", { n: pending })}</span> : null}
          {session.checkOutInside === false ? <span className="att-late">{t("att.recent.outside")}</span> : null}
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- check sheet

function CheckSheet({
  kind,
  file,
  status,
  onClose,
  onDone,
  save,
}: {
  kind: "in" | "out";
  file: AttendanceFile;
  status: Approved;
  onClose: () => void;
  onDone: (text: string, tone: "ok" | "warning" | "critical") => void;
  save: (change: (f: AttendanceFile) => AttendanceFile) => AttendanceFile | null;
}) {
  const t = useT();
  const clinic = status.clinic;
  const [reading, setReading] = useState<Reading | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [locating, setLocating] = useState(true);
  const [reason, setReason] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // One id per press of the button: a resend after a timeout is the same check-in.
  const clientId = useRef(randomId());

  const locate = useCallback(async () => {
    setLocating(true);
    setProblem(null);
    setReading(null);
    if (!(await ensureLocationPermission())) {
      setProblem(t("att.location.permission"));
      setLocating(false);
      return;
    }
    const outcome = await readLocation(30_000);
    setLocating(false);
    if (outcome.ok) setReading(outcome.reading);
    else setProblem(t(`att.location.${outcome.error}` as "att.location.timeout"));
  }, [t]);

  useEffect(() => {
    // Reading the position once on opening is the point of this screen.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void locate();
  }, [locate]);

  const now = new Date();
  const judged = reading ? where(clinic, reading) : null;
  const early = kind === "in" ? earlyMinutes(status.shift, clinic, now) : 0;
  const late = kind === "out" && status.open ? lateMinutes(status.open, clinic, now) : 0;
  const noShift = kind === "in" && !status.shift;
  const reasonRequired = noShift;
  const reasonOffered = noShift || early > 0 || late > 0;
  // Checking in needs to be inside; checking out anywhere is allowed but flagged.
  const blocked = kind === "in" && (!judged || !judged.inside || reading?.mock === true);

  async function confirm() {
    if (!reading || sending) return;
    if (reasonRequired && !reason.trim()) {
      setError(t("att.overtime.reasonRequired"));
      return;
    }
    setSending(true);
    setError(null);
    const item = queued(kind, clientId.current, reading, reasonOffered ? reason : null);
    // Something older is still waiting: this one goes after it, in order.
    if ((readAttendance()?.queue.length ?? 0) > 0) {
      save((f) => ({ ...f, queue: [...f.queue.filter((q) => q.clientId !== item.clientId), item] }));
      setSending(false);
      onDone(t("att.done.queued"), "warning");
      return;
    }
    try {
      const answer = await api.postCheck(
        file.serverUrl,
        file.deviceToken ?? "",
        kind,
        checkRequest(item, native().elapsedRealtime(), native().bootCount()),
      );
      const flagged = answer.flagged.length > 0;
      onDone(
        kind === "in"
          ? t("att.done.in", { time: clock(answer.session.checkInAt, status.user.locale, clinic.timezone) })
          : t("att.done.out", { time: hoursText(answer.session.workedMinutes, t("att.hourMark")) }) +
              (flagged ? ` ${t("att.done.flagged")}` : ""),
        flagged ? "warning" : "ok",
      );
    } catch (e) {
      if (e instanceof Unreachable) {
        // Kept on the phone and sent when the server answers again.
        save((f) => ({ ...f, queue: [...f.queue.filter((q) => q.clientId !== item.clientId), item] }));
        onDone(t("att.done.queued"), "warning");
        return;
      }
      setError(refusalText(t, api.attendanceError(e)));
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="scrim" onClick={onClose}>
      <div className="sheet" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
        <div className="grabber" />
        <div className="sheet-head">
          <h3>{kind === "in" ? t("att.checkIn") : t("att.checkOut")}</h3>
          <button className="icon-btn" onClick={onClose} aria-label={t("common.close")}>
            <Icon name="close" />
          </button>
        </div>

        <div className="card">
          {locating ? (
            <div className="row">
              <Spinner /> {t("att.location.reading")}
            </div>
          ) : problem ? (
            <Alert tone="critical">{problem}</Alert>
          ) : judged && reading ? (
            <>
              {reading.mock ? (
                <Alert tone="critical">{t("att.location.mock")}</Alert>
              ) : judged.inside ? (
                <Alert tone="ok">{t("att.location.inside", { distance: Math.round(judged.distanceM), clinic: clinic.name })}</Alert>
              ) : !judged.precise ? (
                <Alert tone="warning">
                  {t("att.location.imprecise", { accuracy: Math.round(reading.accuracy), max: clinic.maxAccuracyM })}
                </Alert>
              ) : (
                <Alert tone={kind === "in" ? "critical" : "warning"}>
                  {t(kind === "in" ? "att.location.outsideIn" : "att.location.outsideOut", {
                    distance: Math.round(judged.distanceM),
                    radius: clinic.radiusM,
                  })}
                </Alert>
              )}
            </>
          ) : null}
          {!locating ? (
            <button className="block" onClick={() => void locate()}>
              <Icon name="refresh" /> {t("att.location.again")}
            </button>
          ) : null}
        </div>

        {kind === "in" && early > 0 ? <p className="hint">{t("att.overtime.earlyHint", { n: early })}</p> : null}
        {kind === "out" && late > 0 ? <p className="hint">{t("att.overtime.lateHint", { n: late })}</p> : null}
        {noShift ? <p className="hint">{t("att.overtime.noShiftHint")}</p> : null}
        {reasonOffered ? (
          <>
            <label htmlFor="ot-reason">{reasonRequired ? t("att.overtime.reasonNeeded") : t("att.overtime.reasonOptional")}</label>
            <textarea id="ot-reason" className="att-reason" value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} />
          </>
        ) : null}

        <p className="hint">{kind === "in" ? t("att.confirm.in") : t("att.confirm.out")}</p>
        {error ? <Alert tone="critical">{error}</Alert> : null}
        <button className="primary block big" disabled={!reading || sending || blocked} onClick={() => void confirm()}>
          {sending ? <Spinner /> : null}
          {kind === "in" ? t("att.confirm.checkIn") : t("att.confirm.checkOut")}
        </button>
      </div>
    </div>
  );
}
