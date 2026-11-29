import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { call, errorText, useLatestThread, useLinkedDevices, useMachineDetails } from "../api";
import type { MachineDetails as Details, DiskUsage, LocalProject, MachineView, PairingKind, Size } from "../types";
import {
  ACTIONS,
  autoSleep,
  computeHourly,
  duration,
  gigabytes,
  growDisk,
  hourly,
  instanceLabel,
  monthly,
  shapeFits,
  STAY_AWAKE,
  keepAwake,
  machineKey,
  money,
  powerAction,
  openIn,
  primaryAction,
  resizeHint,
  resizeTo,
  seedOf,
  shortDate,
  signInTo,
  sizeOf,
  timeLeft,
  type Action,
} from "../machine";
import { AgentName } from "./AgentLogos";
import { BoatIcon } from "./BoatIcon";
import { DeleteErrorNote, Dots, useArmed, useDetail, useEscape, useSecsLeft } from "./common";
import { Icon } from "./Icons";
import { ProjectPicker } from "./ProjectPicker";
import { SubHeader } from "./SubHeader";

interface Props {
  machine: MachineView;
  sizes: Size[];
  /** while a GitHub device sign-in waits: the code its page asks for */
  signInCode: string | null;
  /** while an agent OAuth sign-in waits: clickable browser login URL */
  signInUrl: string | null;
  /** latest UiState; every new one triggers a details refetch */
  version: unknown;
  pending: string | null;
  deleteError: string | null;
  /** opened from the row's "Add a project…" or "Add one": start with the project picker open */
  pickProject: boolean;
  /** hide back button when shown beside the fleet roster in desktop web mode */
  hideBack?: boolean;
  onAction: (a: Action) => void;
  onAddProject: (p: LocalProject) => void;
  onDismissDeleteError: () => void;
  onError: (text: string) => void;
  onBack: () => void;
}

export function MachineDetails({
  machine: m,
  sizes,
  signInCode,
  signInUrl,
  version,
  pending,
  deleteError,
  pickProject,
  hideBack,
  onAction,
  onAddProject,
  onDismissDeleteError,
  onError,
  onBack,
}: Props) {
  const d = useMachineDetails(m.id, version, onError);
  const busy = !!pending;
  const gone = m.state === "missing";
  const latestThread = useLatestThread(m.id);
  const primary = primaryAction(m) ?? (m.paired ? openIn(latestThread) : ACTIONS.pair);
  const [primaryArmed, armPrimary] = useArmed();

  const runPrimary = () =>
    primary.cmd === "delete_machine" ? armPrimary(() => onAction(primary)) : onAction(primary);

  return (
    <div className={`view details state-${m.state}`}>
      {hideBack ? (
        <div className="subheader is-static">
          <span className="subheader-kicker">DOSSIER</span>
          <h2>{m.name}</h2>
          <span className="chip">{m.size}</span>
          <span className="chip">{m.region}</span>
        </div>
      ) : (
        <SubHeader title={m.name} onBack={onBack} />
      )}
      <div className="view-body details-body">
        <Glance m={m} size={sizeOf(sizes, m.size)} d={d} />
        {gone ? null : <Power m={m} busy={busy} onAction={onAction} />}
        {gone ? null : <Disk m={m} usage={d?.diskUsage ?? m.diskUsage} sizes={sizes} busy={busy} onAction={onAction} />}
        <Agents m={m} d={d} signInUrl={signInUrl} pending={pending} onAction={onAction} />
        <GitHub m={m} signedIn={m.githubSignedIn || !!d?.githubSignedIn} signInCode={signInCode} pending={pending} onAction={onAction} />
        {gone ? null : <Connect m={m} d={d} pending={pending} onAction={onAction} onError={onError} />}
        <Projects m={m} pickProject={pickProject} onAddProject={onAddProject} />
        <MachineMore
          m={m}
          sizes={sizes}
          busy={busy}
          deleteError={deleteError}
          onAction={onAction}
          onDismissDeleteError={onDismissDeleteError}
        />
        <p className="details-meta">
          {d ? (
            <>
              <span>T3 {d.t3Version}</span>
              <span className="sep">·</span>
              <span>created {shortDate(d.createdAt)}</span>
              <span className="sep">·</span>
              <span className="selectable details-id">{m.id}</span>
            </>
          ) : (
            <span className="skel skel-meta" />
          )}
        </p>
      </div>
      <div className="view-foot details-foot">
        <button
          className={`btn btn-lg ${primaryArmed ? "btn-danger" : primary.solid ? "btn-solid" : "btn-outline"}`}
          disabled={busy}
          aria-busy={busy}
          onClick={runPrimary}
        >
          {pending ? (
            <>
              <Dots /> {pending}
            </>
          ) : primaryArmed ? (
            "Confirm"
          ) : (
            <>
              {primary.label}
              {primary.cmd === "open_machine" && !primary.solid ? <Icon name="open" size={10} /> : null}
            </>
          )}
        </button>
      </div>
    </div>
  );
}

/** What a user scans for first: is it working, what is it, what does it cost. */
function Glance({ m, size, d }: { m: MachineView; size: Size | undefined; d: Details | null }) {
  // "Working · 2 threads · 3 subagents" → headline "Working", the rest underneath
  const detail = useDetail(m);
  const [headline, ...rest] = detail.split(" · ");
  return (
    <section className="glance" aria-label={`${m.name}: ${detail}`}>
      <div className="glance-top">
        <div className="glance-boat">
          <BoatIcon state={m.state} seed={seedOf(machineKey(m))} />
        </div>
        <div className="glance-text">
          <span className="glance-state">
            <i className="state-dot" aria-hidden />
            {headline}
          </span>
          {rest.length ? <span className="glance-detail">{rest.join(" · ")}</span> : null}
          <span className="glance-spec">
            <span className="chip">{m.size}</span>
            <span className="chip">{instanceLabel(m.instanceType)}</span>
            <span className="chip">{m.region}</span>
            {size ? <span>{size.spec}</span> : null}
            <span className="glance-rate">{hourly(m.hourlyRate)} awake</span>
          </span>
          <span className="glance-spec glance-disk">
            {m.diskGb} GB disk · {monthly(m.idleMonthly)} asleep
          </span>
        </div>
      </div>
      <div className="glance-costs">
        <Stat label="today" value={d && money(d.costToday)} />
        <Stat label="this month" value={d && money(d.costMonth)} />
        <Stat label="awake today" value={d && duration(d.awakeSecsToday)} />
      </div>
    </section>
  );
}

function Stat({ label, value }: { label: string; value: string | null }) {
  return (
    <div className="cost">
      <span className="caption">{label}</span>
      <span className="cost-value">{value ?? <span className="skel skel-value" />}</span>
    </div>
  );
}

function Section({ title, count, extra, children }: { title: string; count?: number; extra?: ReactNode; children: ReactNode }) {
  return (
    <section className="section">
      <div className="section-head">
        <span className="caption">
          {title}
          {count ? <span className="count">{count}</span> : null}
        </span>
        <span className="section-rule" />
        {extra}
      </div>
      {children}
    </section>
  );
}

function Power({ m, busy, onAction }: { m: MachineView; busy: boolean; onAction: (a: Action) => void }) {
  const power = powerAction(m);
  // optimistic, so the switch moves on click; the next state is the source of truth
  const [want, setWant] = useState<boolean | null>(null);
  useEffect(() => {
    if (!busy) setWant(null);
  }, [busy]);
  const on = want ?? !m.keepAwakeForever;

  return (
    <Section title="power">
      <label className="toggle">
        <span className="toggle-text">
          <span className="toggle-name">Auto sleep</span>
          <span className="hint">
            {on
              ? `Sleeps 3 min after agents finish; asleep bills disk only (${monthly(m.idleMonthly)})`
              : `Stays up and bills ${hourly(m.hourlyRate)} until you turn this back on`}
          </span>
        </span>
        <input
          type="checkbox"
          role="switch"
          className="switch"
          checked={on}
          disabled={busy}
          onChange={(e) => {
            setWant(e.target.checked);
            onAction(autoSleep(e.target.checked));
          }}
        />
      </label>
      <div className="power-row">
        <button className="btn btn-sm btn-quiet" disabled={busy || !power} onClick={() => power && onAction(power)}>
          {(power ?? ACTIONS.sleep).label}
        </button>
        {on ? <StayAwake m={m} busy={busy} onAction={onAction} /> : null}
      </div>
    </Section>
  );
}

/** Like caffeinate: a one-time "stay up at least this long", which simply runs out. */
function StayAwake({ m, busy, onAction }: { m: MachineView; busy: boolean; onAction: (a: Action) => void }) {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  useEscape(open, close);
  const left = useSecsLeft(m.keepAwakeUntil);

  if (m.keepAwakeUntil !== null) {
    return (
      <div className="stay-awake is-on" role="status">
        <i className="state-dot" aria-hidden />
        <span className="stay-awake-left">Awake · {timeLeft(left)} left</span>
        <button className="btn btn-link" disabled={busy} onClick={() => onAction(keepAwake(0))}>
          Stop
        </button>
      </div>
    );
  }
  return (
    <div className="stay-awake">
      <button
        className={`btn btn-sm btn-quiet stay-awake-btn${open ? " is-open" : ""}`}
        aria-expanded={open}
        disabled={busy}
        onClick={() => setOpen((o) => !o)}
      >
        Stay awake for…
        <Icon name="chevron" size={8} />
      </button>
      {open ? (
        <div className="segmented stay-awake-options" role="menu">
          {STAY_AWAKE.map((min) => (
            <button
              key={min}
              role="menuitem"
              onClick={() => {
                setOpen(false);
                onAction(keepAwake(min));
              }}
            >
              {duration(min * 60)}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/** How full the disk is, and the one-click fix when it nearly is. */
function Disk({
  m,
  usage,
  sizes,
  busy,
  onAction,
}: {
  m: MachineView;
  usage: DiskUsage | null;
  sizes: Size[];
  busy: boolean;
  onAction: (a: Action) => void;
}) {
  const grow = growDisk(m, sizes);
  const pct = usage ? Math.round(usage.usedPercent) : null;
  return (
    <Section title="disk" extra={<span className="caption">{m.diskGb} GB</span>}>
      {usage && pct !== null ? (
        <div className={`disk${m.diskWarning ? " is-warn" : ""}`}>
          <div
            className="disk-bar"
            role="meter"
            aria-label="Disk used"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={pct}
          >
            <i style={{ width: `${Math.min(100, Math.max(0, usage.usedPercent))}%` }} />
          </div>
          <span className="disk-text">
            {gigabytes(usage.usedBytes)} of {gigabytes(usage.totalBytes)} used · {pct}%
          </span>
        </div>
      ) : (
        <span className="hint">Usage shows once it has been awake</span>
      )}
      {m.diskWarning ? (
        <div className="disk-warn" role="status">
          <span className="hint is-error">
            {grow ? "Nearly full: builds and clones may fail" : "Nearly full, and at its size's limit: resize to a bigger size to grow it"}
          </span>
          {grow ? (
            <button className="btn btn-sm btn-outline" disabled={busy} onClick={() => onAction(grow)}>
              {grow.label}
            </button>
          ) : null}
        </div>
      ) : null}
      <span className="hint">
        {monthly(m.idleMonthly)} even while asleep · grows, never shrinks
        {grow && !m.diskWarning ? (
          <>
            {" · "}
            <button className="btn btn-link disk-grow-link" disabled={busy} onClick={() => onAction(grow)}>
              {grow.label}
            </button>
          </>
        ) : null}
      </span>
    </Section>
  );
}

/** GitHub on the machine: private repos clone and agents can push. */
function GitHub({
  m,
  signedIn,
  signInCode,
  pending,
  onAction,
}: {
  m: MachineView;
  signedIn: boolean;
  signInCode: string | null;
  pending: string | null;
  onAction: (a: Action) => void;
}) {
  const running = pending === ACTIONS.github.busy;
  return (
    <Section title="github">
      <ul className="lines">
        <li className="line">
          <span className="line-main">GitHub</span>
          {signedIn ? (
            <span className="line-ok">
              <Icon name="check" size={10} /> signed in
            </span>
          ) : (
            <button
              className="btn btn-sm btn-outline"
              disabled={!!pending || m.state === "missing"}
              aria-busy={running}
              onClick={() => onAction(ACTIONS.github)}
            >
              {running ? (
                <>
                  <Dots /> {ACTIONS.github.busy}
                </>
              ) : (
                ACTIONS.github.label
              )}
            </button>
          )}
        </li>
        {running && signInCode ? (
          <li className="line">
            <span className="line-main line-dim">
              Enter <code className="step-code">{signInCode}</code> on GitHub's page
            </span>
          </li>
        ) : signedIn ? null : (
          <li className="line">
            <span className="line-main line-dim">So private repos clone and agents can push</span>
          </li>
        )}
      </ul>
    </Section>
  );
}

function Agents({
  m,
  d,
  signInUrl,
  pending,
  onAction,
}: {
  m: MachineView;
  d: Details | null;
  signInUrl: string | null;
  pending: string | null;
  onAction: (a: Action) => void;
}) {
  const [signingIn, setSigningIn] = useState<string | null>(null);
  useEffect(() => {
    if (!pending) setSigningIn(null);
  }, [pending]);
  const safeSignInUrl = signInUrl && signInUrl.startsWith("https://") ? signInUrl : null;
  const anySigningIn = pending === signInTo("Codex").busy;
  return (
    <Section title="agents">
      <ul className="lines">
        {d ? (
          <>
            {d.agents.map((a) => {
              const running = signingIn === a.name && pending === signInTo(a.name).busy;
              return (
                <li key={a.name} className="line">
                  <span className="line-main">
                    <AgentName name={a.name} />
                  </span>
                  {a.signedIn ? (
                    <span className="line-ok">
                      <Icon name="check" size={10} /> signed in
                    </span>
                  ) : m.signedOut.includes(a.name) ? (
                    <button
                      className="btn btn-sm btn-outline"
                      disabled={!!pending || m.state === "missing"}
                      aria-busy={running}
                      onClick={() => {
                        setSigningIn(a.name);
                        onAction(signInTo(a.name));
                      }}
                    >
                      {running ? (
                        <>
                          <Dots /> Signing in…
                        </>
                      ) : (
                        "Sign in"
                      )}
                    </button>
                  ) : (
                    <span className="caption">signed out</span>
                  )}
                </li>
              );
            })}
            {anySigningIn && safeSignInUrl ? (
              <li className="line">
                <span className="line-main line-dim">
                  Finish sign-in in your browser:{" "}
                  <a href={safeSignInUrl} target="_blank" rel="noopener noreferrer" className="btn btn-link">
                    Open sign-in page
                  </a>
                </span>
              </li>
            ) : null}
          </>
        ) : (
          <Skeleton rows={2} />
        )}
      </ul>
    </Section>
  );
}

async function copyText(text: string): Promise<boolean> {
  const direct = await navigator.clipboard?.writeText(text).then(() => true, () => false);
  if (direct) return true;
  const el = document.createElement("textarea");
  el.value = text;
  el.setAttribute("readonly", "");
  el.style.position = "fixed";
  el.style.opacity = "0";
  document.body.appendChild(el);
  el.select();
  const ok = document.execCommand?.("copy") ?? false;
  document.body.removeChild(el);
  return ok;
}

function Connect({
  m,
  d,
  pending,
  onAction,
  onError,
}: {
  m: MachineView;
  d: Details | null;
  pending: string | null;
  onAction: (a: Action) => void;
  onError: (text: string) => void;
}) {
  const addressInput = useRef<HTMLInputElement>(null);
  const { devices } = useLinkedDevices(d?.connect);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [mintingKey, setMintingKey] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const address = d?.handoff?.address;
  const running = !!d?.handoff?.settingUp || pending === ACTIONS.connect.busy;
  const asleep = m.state === "asleep" || m.state === "sleeping";
  const awake = m.state === "idle" || m.state === "working";
  const reachable = awake && d?.handoff?.reachable === true;
  const canMint = Boolean(address || d?.connect);
  const status = asleep ? "Asleep" : m.state === "waking" ? "Waking up" : reachable ? "Reachable"
    : awake && d?.handoff?.reachable !== false ? "Unverified" : "Unreachable";

  useEffect(() => {
    setCopiedKey(null);
    setFeedback(null);
  }, [m.id]);

  const copyAddress = async () => {
    if (!address) return;
    const copied = await copyText(address);
    if (!copied) {
      addressInput.current?.focus();
      addressInput.current?.select();
      if (!document.execCommand?.("copy")) {
        onError("Couldn't copy the handoff address to the clipboard.");
        return;
      }
    }
    setCopiedKey("address");
    setFeedback("Copied handoff address.");
  };

  // Mints a fresh one-time pairing URL or `t3 environment link` command per click; the secret
  // never lives in React state or the DOM (same approach as InstaADE's one-time pairing copy).
  const copyHandoffLink = async (key: string, kind: PairingKind, deviceLabel?: string) => {
    setMintingKey(key);
    try {
      const link = await call("create_handoff_link", { id: m.id, kind, deviceLabel });
      const ok = await copyText(link.value);
      if (!ok) {
        onError("Couldn't copy the pairing link to the clipboard.");
        return;
      }
      setCopiedKey(key);
      const mins = Math.max(1, Math.round(link.expiresInSecs / 60));
      if (kind === "pairUrl") {
        setFeedback(
          deviceLabel
            ? `Copied one-time pairing link for ${deviceLabel}. Paste in T3 Code → Settings → Environments → Add or Add route (works once, ${mins} min).`
            : `Copied one-time pairing link. Paste in T3 Code → Settings → Environments → Add or Add route (works once, ${mins} min).`,
        );
      } else {
        setFeedback(
          deviceLabel
            ? `Copied one-time link command for ${deviceLabel}. Run it there to link this machine (works once, ${mins} min).`
            : `Copied one-time link command. Run it on another device to link this machine (works once, ${mins} min).`,
        );
      }
    } catch (e) {
      onError(errorText(e));
    } finally {
      setMintingKey((cur) => (cur === key ? null : cur));
    }
  };

  const otherDevices = devices ?? [];
  const firstDevice = otherDevices[0]?.label;

  return (
    <Section title="Cross-machine handoffs">
      <ul className="lines">
        {d ? (
          <>
            <li className="line">
              <span className="line-main">T3 Connect</span>
              {running ? (
                <span className="line-status line-dim" role="status">
                  <Dots /> Waiting for setup
                </span>
              ) : d.connect ? (
                <>
                  <span className={reachable ? "line-ok" : "line-status line-dim"} role="status">
                    {reachable ? <Icon name="check" size={10} /> : null} {status}
                  </span>
                  {awake && !reachable ? (
                    <button
                      type="button"
                      className="btn btn-sm btn-outline"
                      disabled={!!pending}
                      onClick={() => onAction(ACTIONS.connect)}
                    >
                      Check connection
                    </button>
                  ) : null}
                </>
              ) : (
                <button
                  className="btn btn-sm btn-outline"
                  disabled={!!pending}
                  onClick={() => onAction(ACTIONS.connect)}
                >
                  {ACTIONS.connect.label}
                </button>
              )}
            </li>
            {address ? (
              <>
                <li className="line">
                  <code className="handoff-preview" title={`${address}/pair#token=••••••`}>
                    {address}/pair#token=••••••
                  </code>
                  <button
                    type="button"
                    className="btn btn-sm btn-outline"
                    disabled={!!pending || !!mintingKey}
                    aria-busy={mintingKey === "pairUrl"}
                    onClick={() => void copyHandoffLink("pairUrl", "pairUrl")}
                  >
                    {mintingKey === "pairUrl" ? (
                      <>
                        <Dots /> Minting
                      </>
                    ) : copiedKey === "pairUrl" ? (
                      "Copied"
                    ) : (
                      "Copy pairing link"
                    )}
                  </button>
                </li>
                <li className="line handoff-address">
                  <input ref={addressInput} aria-label="Handoff address" value={address} readOnly />
                  <span className="handoff-actions">
                    <button type="button" className="btn btn-sm btn-quiet" onClick={() => void copyAddress()}>
                      {copiedKey === "address" ? "Copied" : "Copy address"}
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm btn-quiet"
                      disabled={!!pending || !!mintingKey}
                      aria-busy={mintingKey === "cli"}
                      onClick={() => void copyHandoffLink("cli", "cliCommand")}
                    >
                      {mintingKey === "cli" ? (
                        <>
                          <Dots /> Minting
                        </>
                      ) : copiedKey === "cli" ? (
                        "Copied"
                      ) : (
                        "Copy CLI link"
                      )}
                    </button>
                  </span>
                </li>
              </>
            ) : null}

            <li className="line handoff-subhead">
              <div className="linked-device">
                <span className="linked-device-name">This computer</span>
                <span className={`linked-device-status${m.paired ? " is-ok" : ""}`}>
                  {m.paired ? "Paired locally" : "Not paired yet"}
                </span>
              </div>
              <button
                type="button"
                className="btn btn-sm btn-quiet"
                disabled={!!pending}
                onClick={() => onAction(ACTIONS.pair)}
              >
                {m.paired ? "Pair again" : "Pair"}
              </button>
            </li>

            {otherDevices.map((dev) => {
              const cliKey = `dev-cli:${dev.environmentId}`;
              const urlKey = `dev-url:${dev.environmentId}`;
              return (
                <li key={dev.environmentId} className="line">
                  <div className="linked-device">
                    <span className="linked-device-name" title={dev.label}>
                      {dev.label}
                    </span>
                    <span className={`linked-device-status${dev.reachable ? " is-ok" : ""}`}>
                      {dev.reachable === true ? "Reachable" : dev.reachable === false ? "Unreachable" : "Linked device"}
                    </span>
                  </div>
                  {canMint ? (
                    <span className="handoff-actions">
                      <button
                        type="button"
                        className="btn btn-sm btn-outline"
                        disabled={!!pending || !!mintingKey}
                        aria-busy={mintingKey === cliKey}
                        title={`Copy one-time t3 environment link command for ${dev.label}`}
                        onClick={() => void copyHandoffLink(cliKey, "cliCommand", dev.label)}
                      >
                        {mintingKey === cliKey ? <Dots /> : copiedKey === cliKey ? "Copied" : "Copy link"}
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-quiet"
                        disabled={!!pending || !!mintingKey}
                        aria-busy={mintingKey === urlKey}
                        title={`Copy one-time pairing URL for ${dev.label}`}
                        onClick={() => void copyHandoffLink(urlKey, "pairUrl", dev.label)}
                      >
                        {mintingKey === urlKey ? <Dots /> : copiedKey === urlKey ? "Copied" : "Pair URL"}
                      </button>
                    </span>
                  ) : (
                    <span className="caption">Needs T3 Connect</span>
                  )}
                </li>
              );
            })}

            {feedback ? (
              <li className="hint handoff-feedback" role="status">
                {feedback}
              </li>
            ) : (
              <li className="hint handoff-hint">
                {running
                  ? d.connect
                    ? "Waiting for the T3 Connect tunnel to answer."
                    : "Approve T3 Connect in the browser when prompted."
                  : !d.connect
                    ? firstDevice
                      ? `Turn on T3 Connect so ${firstDevice} and other devices can reach this machine.`
                      : "Use your T3 account to make this machine reachable from your other devices."
                    : asleep
                      ? "Asleep. Copying a pairing link wakes this machine automatically."
                      : reachable
                        ? "Paste a one-time pairing link in T3 Code → Settings → Environments → Add (or Add route), or run Copy link on another device."
                        : "T3 Connect is configured. Reachability will update while the machine is awake."}
              </li>
            )}
          </>
        ) : (
          <Skeleton rows={1} />
        )}
      </ul>
    </Section>
  );
}

/** Its T3 projects, and adding one the way T3 Code's "Add to another machine" does. */
function Projects({
  m,
  pickProject,
  onAddProject,
}: {
  m: MachineView;
  pickProject: boolean;
  onAddProject: (p: LocalProject) => void;
}) {
  const gone = m.state === "missing";
  if (gone && !m.projects.length) return null;
  return (
    <Section title="projects" count={m.projects.length}>
      <ul className="lines">
        {m.projects.map((p) => (
          <li key={p.id} className="line">
            <span className="line-main" title={p.title}>
              {p.title}
            </span>
            {p.status ? (
              <span className="line-status caption" title={p.status}>
                <Dots /> {p.status}
              </span>
            ) : null}
          </li>
        ))}
        {!m.projects.length && !gone ? (
          <li className="line">
            <span className="line-main line-dim">Cloned from its git remote, .env files included</span>
          </li>
        ) : null}
        {gone ? null : (
          <li className="line line-send">
            <ProjectPicker m={m} initialOpen={pickProject} onAdd={onAddProject} />
          </li>
        )}
      </ul>
    </Section>
  );
}


/** The rare stuff: size and delete, folded away. */
function MachineMore({
  m,
  sizes,
  busy,
  deleteError,
  onAction,
  onDismissDeleteError,
}: {
  m: MachineView;
  sizes: Size[];
  busy: boolean;
  deleteError: string | null;
  onAction: (a: Action) => void;
  onDismissDeleteError: () => void;
}) {
  const ref = useRef<HTMLDetailsElement>(null);
  const [deleteArmed, armDelete] = useArmed();
  const gone = m.state === "missing";

  // a refused delete (from here or the list) must be visible
  useEffect(() => {
    if (deleteError && ref.current) ref.current.open = true;
  }, [deleteError]);

  return (
    <details ref={ref} className="section more">
      <summary className="section-head">
        <span className="caption">machine</span>
        <span className="section-rule" />
        <span className="caption more-peek">{gone ? "gone" : `${m.size} · ${hourly(m.hourlyRate)}`}</span>
        <Icon name="chevron" size={8} />
      </summary>
      <div className="more-body">
        {gone ? null : (
          <div className="more-group">
            <span className="toggle-name">Size</span>
            <div className="segmented" role="radiogroup" aria-label="Size">
              {sizes.map((s) => {
                const fits = shapeFits(s, m.instanceType, m.diskGb);
                return (
                  <button
                    key={s.id}
                    role="radio"
                    aria-checked={s.id === m.size}
                    className={s.id === m.size ? "is-on" : undefined}
                    disabled={busy || !fits}
                    title={fits ? undefined : s.vmOnly && m.instanceType === "default" ? "Needs a vm or performance machine" : `Its disk tops out at ${s.maxDisk} GB`}
                    onClick={() => s.id !== m.size && onAction(resizeTo(s.id))}
                  >
                    {s.id}
                    <small>{s.spec}</small>
                    <small>{hourly(computeHourly(s, m.instanceType))}</small>
                  </button>
                );
              })}
            </div>
            <span className="hint">{resizeHint(m)}</span>
          </div>
        )}
        <div className="more-group">
          <button
            className={`btn btn-sm ${deleteArmed ? "btn-danger" : "btn-quiet is-danger"} delete-btn`}
            disabled={busy}
            onClick={() => armDelete(() => onAction(ACTIONS.del))}
          >
            {deleteArmed ? "Click again to delete forever" : "Delete machine…"}
          </button>
          {deleteError ? (
            <DeleteErrorNote
              error={deleteError}
              busy={busy}
              onDeleteAnyway={() => onAction(ACTIONS.deleteAnyway)}
              onKeep={onDismissDeleteError}
            />
          ) : null}
        </div>
      </div>
    </details>
  );
}

function Skeleton({ rows }: { rows: number }) {
  return (
    <>
      {Array.from({ length: rows }, (_, i) => (
        <li key={i} className="line" aria-hidden>
          <span className="skel" style={{ width: `${40 - i * 10}%` }} />
        </li>
      ))}
    </>
  );
}
