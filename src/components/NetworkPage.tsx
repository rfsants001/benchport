import { diagnostic, t, language, statusLabel } from "../i18n";
import { useEffect, useRef, useState } from "react";
import {
  changeVpn,
  grantPreview,
  listPreviews,
  revokePreview,
  vpnStatus,
  type PreviewGrant,
  type Provider,
  type VpnStatus,
} from "../api";

export function NetworkPage({
  visible,
  runs,
  presenting,
}: {
  presenting: boolean;
  visible: boolean;
  runs: { runId: string; projectName: string; label: string; port?: number }[];
}) {
  const providers: [Provider, string][] = [
    ["netbird", "NetBird"],
    ["zerotier", "ZeroTier"],
    ["headscale", t("headscaleTailscaleClient")],
  ];

  const [provider, setProvider] = useState<Provider>("netbird");
  const [target, setTarget] = useState("");
  const [snapshot, setSnapshot] = useState<VpnStatus | null>(null);
  const [pending, setPending] = useState(false);
  const [statusError, setStatusError] = useState("");
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const [network, setNetwork] = useState("");
  const [host, setHost] = useState("");
  const [peer, setPeer] = useState("");
  const [front, setFront] = useState("");
  const [api, setApi] = useState("");
  const [duration, setDuration] = useState(30);
  const [grants, setGrants] = useState<PreviewGrant[]>([]);
  const grantRevision = useRef(0);
  const [synced, setSynced] = useState("");
  const [stale, setStale] = useState(false);
  const [revoking, setRevoking] = useState<string>();
  const [sharing, setSharing] = useState(false);
  const candidates = runs.filter((run) => run.port);
  const activeNetwork = snapshot?.networks.find((item) => item.id === network);
  const stripPrefix = (address: string) => address.split("/")[0];
  const availablePeers = (snapshot?.peers ?? []).flatMap((item) =>
    item.addresses.filter(Boolean).map((address) => ({ address: stripPrefix(address), name: item.name || item.id })),
  );

  useEffect(() => {
    if (!visible) return;
    let disposed = false;
    let timer: number;
    async function refresh() {
      const id = ++grantRevision.current;
      try {
        const items = await listPreviews();
        if (disposed || id !== grantRevision.current) return;
        setGrants(items);
        setStale(false);
        setSynced(new Date().toLocaleTimeString(language()));
      } catch {
        if (!disposed && id === grantRevision.current) setStale(true);
      } finally {
        if (!disposed) timer = window.setTimeout(refresh, 3000);
      }
    }
    void refresh();
    return () => {
      disposed = true;
      window.clearTimeout(timer);
    };
  }, [visible, revision]);

  async function revoke(id: string) {
    setRevoking(id);
    try {
      await revokePreview(id);
      grantRevision.current++;
      setGrants((items) => items.filter((item) => item.id !== id));
    } catch (cause) {
      setError(t("revocationNotConfirmed") + " " + diagnostic(cause));
      setStale(true);
    } finally {
      setRevoking(undefined);
    }
  }

  async function share() {
    if (sharing || !canShare) return;
    setSharing(true);
    setError("");
    try {
      const grant = await grantPreview({
        provider,
        network_id: network,
        host,
        peer,
        front_run_id: front,
        api_run_id: api || null,
        minutes: duration,
      });
      grantRevision.current++;
      setGrants((items) => [...items.filter((item) => item.id !== grant.id), grant]);
    } catch (cause) {
      setError(diagnostic(cause));
    } finally {
      setSharing(false);
    }
  }

  useEffect(() => {
    if (!visible || pending) return;
    let disposed = false;
    let timer: number;
    async function refresh() {
      try {
        const status = await vpnStatus(provider);
        if (!disposed) {
          setSnapshot(status);
          setStatusError(status ? "" : "unknown");
        }
      } catch (cause) {
        if (!disposed) {
          setSnapshot(null);
          setStatusError(diagnostic(cause));
        }
      } finally {
        if (!disposed) timer = window.setTimeout(refresh, 12000);
      }
    }
    void refresh();
    return () => {
      disposed = true;
      window.clearTimeout(timer);
    };
  }, [provider, visible, pending, revision]);

  async function change(connect: boolean) {
    if (!connect && !window.confirm(t("disconnectThisVpnConnectionOtherApplicationsUsing"))) return;
    setPending(true);
    setError("");
    try {
      await changeVpn(provider, connect, target.trim());
    } catch (cause) {
      setError(diagnostic(cause));
    } finally {
      setPending(false);
    }
  }

  const available = snapshot?.availability === "Client available";
  const canShare =
    available &&
    !pending &&
    !!network &&
    !!host &&
    !!peer &&
    host !== peer &&
    activeNetwork?.addresses.some((a) => stripPrefix(a) === host) &&
    availablePeers.some((p) => p.address === peer) &&
    candidates.some((r) => r.runId === front) &&
    (!api || (api !== front && candidates.some((r) => r.runId === api))) &&
    Number.isInteger(duration) &&
    duration >= 1 &&
    duration <= 120;
  return (
    <section className="page" hidden={!visible}>
      <header className="page-head">
        <h1>{t("network")}</h1>
      </header>
      <section className="project-details grants">
        <h2>{t("sharedAccess")}</h2>
        {stale ? (
          <p role="alert" className="notice">
            {t("couldNotRefreshAccessMayStillBe") + " "}
            {synced || t("unknown")}
          </p>
        ) : (
          <p className="muted">
            {synced ? (grants.length ? t("lastSync") + " " : t("noActiveGrants") + " ") + synced : t("checkingAccess")}
          </p>
        )}
        {grants.map((grant) => (
          <article className="project-details" key={grant.id}>
            <h3>{t("activeGrant")}</h3>
            <p>
              {grant.peer}
              {" " + t("expires") + " "}
              {new Date(grant.expires_ms).toLocaleTimeString(language())}
            </p>
            {presenting ? (
              <p>{t("privatePreviewHiddenWhilePresenting")}</p>
            ) : (
              <details>
                <summary>{t("revealPrivateLinkAndQr")}</summary>
                <img
                  width="180"
                  height="180"
                  alt={t("qrCodeForThisPrivatePreview")}
                  src={"data:image/svg+xml," + encodeURIComponent(grant.qr_svg)}
                />
                <p>
                  <input
                    value={grant.url}
                    readOnly
                    aria-label={t("privatePreviewLink")}
                    className="project-search"
                    onFocus={(event) => event.target.select()}
                  />
                </p>
                <div className="row wrap">
                  <button
                    onClick={() =>
                      void navigator.clipboard
                        .writeText(grant.url)
                        .catch(() => setError(t("selectTheLinkAndCopyItManually")))
                    }
                  >
                    {t("copyPrivateLink")}
                  </button>
                </div>
              </details>
            )}
            <button aria-busy={revoking === grant.id} disabled={!!revoking} onClick={() => void revoke(grant.id)}>
              {revoking === grant.id ? t("revoking") : t("revokeAccess")}
            </button>
          </article>
        ))}
      </section>
      <div className="row wrap">
        <label className="row">
          {t("provider")}{" "}
          <select
            disabled={pending}
            value={provider}
            onChange={(event) => {
              setProvider(event.target.value as Provider);
              setTarget("");
              setSnapshot(null);
              setError("");
              setStatusError("");
              setNetwork("");
              setHost("");
              setPeer("");
            }}
          >
            {providers.map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <button disabled={pending} onClick={() => setRevision((value) => value + 1)}>
          {t("refresh")}
        </button>
      </div>
      <p role="status" data-working={pending || (!snapshot && !statusError) || undefined}>
        {pending
          ? t("waitingForVpnClient")
          : snapshot
            ? statusLabel(snapshot.availability)
            : statusError
              ? t("clientStatusUnknown")
              : t("checkingClient")}
      </p>
      {statusError && statusError !== "unknown" && (
        <p className="notice" role="alert">
          {statusError}
        </p>
      )}
      {error && (
        <p className="notice" role="alert">
          {diagnostic(error)}
        </p>
      )}
      <section className="project-details">
        <h2>{t("thisWorkstation")}</h2>
        <p>{snapshot?.host_status ? statusLabel(snapshot.host_status) : t("connectionUnknown")}</p>
        {provider !== "netbird" && (
          <label className="row wrap">
            {provider === "zerotier" ? t("networkId") : t("headscaleServerOptional")}
            <input value={target} disabled={pending} onChange={(event) => setTarget(event.target.value)} />
          </label>
        )}
        <div className="row wrap">
          <button
            disabled={!available || pending || (provider === "zerotier" && !target.trim())}
            onClick={() => void change(true)}
          >
            {provider === "zerotier" ? t("joinNetwork") : t("connect")}
          </button>
          <button
            disabled={!available || pending || (provider === "zerotier" && !target.trim())}
            onClick={() => void change(false)}
          >
            {provider === "zerotier" ? t("leaveNetwork") : t("disconnect")}
          </button>
        </div>
        {!!snapshot?.networks.length && (
          <ul>
            {snapshot.networks.map((item) => (
              <li key={item.id}>
                <strong>{item.name || item.id}</strong> · {statusLabel(item.status || "unknown")}
                {item.addresses.length > 0 && " · " + item.addresses.join(", ")}
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="project-details">
        <h2>{t("observedPeers")}</h2>
        {!!snapshot?.peers.length ? (
          <ul>
            {snapshot.peers.map((item) => (
              <li key={item.id}>
                <strong>{item.name || item.id}</strong> ·{" "}
                {item.online === true ? t("online") : item.online === false ? t("offline") : t("unknown")}
                {item.addresses.length > 0 && " · " + item.addresses.join(", ")}
                {item.last_seen && " " + t("lastSeen") + " " + item.last_seen}
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted">{t("noPeerInformationAvailable")}</p>
        )}
      </section>
      <section className="project-details">
        <h2>{t("privatePreviews")}</h2>
        {candidates.length === 0 ? (
          <p>{t("startAWebProfileWithAConfigured")}</p>
        ) : (
          <>
            <div className="profile-fields">
              <label>
                {t("network")}{" "}
                <select
                  value={network}
                  onChange={(event) => {
                    setNetwork(event.target.value);
                    setPeer("");
                    setHost("");
                  }}
                >
                  <option value="">{t("chooseVpnNetwork")}</option>
                  {(snapshot?.networks ?? []).map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name || item.id}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                {t("hostAddress")}{" "}
                <select value={host} onChange={(event) => setHost(event.target.value)}>
                  <option value="">{t("chooseHostAddress")}</option>
                  {(activeNetwork?.addresses ?? []).map((address) => (
                    <option key={address} value={stripPrefix(address)}>
                      {address}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                {t("authorizedPeer")}{" "}
                <select value={peer} onChange={(event) => setPeer(event.target.value)}>
                  <option value="">{t("chooseObservedPeer")}</option>
                  {availablePeers.map((peer) => (
                    <option key={peer.address} value={peer.address}>
                      {peer.name} · {peer.address}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                {t("frontend")}{" "}
                <select
                  value={front}
                  onChange={(event) => {
                    setFront(event.target.value);
                    if (api === event.target.value) setApi("");
                  }}
                >
                  <option value="">{t("chooseLocalRun")}</option>
                  {candidates.map((run) => (
                    <option key={run.runId} value={run.runId}>
                      {run.projectName} · :{run.port}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                {t("apiRoute")}
                <code>/api</code>){" "}
                <select value={api} onChange={(event) => setApi(event.target.value)}>
                  <option value="">{t("useFrontendProcess")}</option>
                  {candidates
                    .filter((run) => run.runId !== front)
                    .map((run) => (
                      <option key={run.runId} value={run.runId}>
                        {run.projectName} · :{run.port}
                      </option>
                    ))}
                </select>
              </label>
              <label>
                {t("expiresInMinutes")}{" "}
                <input
                  type="number"
                  min="1"
                  max="120"
                  value={duration}
                  onChange={(event) => setDuration(Number(event.target.value))}
                />
              </label>
            </div>
            <button
              className="primary"
              aria-busy={sharing}
              disabled={sharing || !canShare}
              onClick={() => void share()}
            >
              {t("createPrivateLink")}
            </button>
          </>
        )}
      </section>
    </section>
  );
}
