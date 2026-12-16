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

const providers: [Provider, string][] = [
  ["netbird", "NetBird"],
  ["zerotier", "ZeroTier"],
  ["headscale", "Headscale / Tailscale client"],
];

export function NetworkPage({
  visible,
  runs,
  presenting,
}: {
  presenting: boolean;
  visible: boolean;
  runs: { runId: string; projectName: string; label: string; port?: number }[];
}) {
  const [provider, setProvider] = useState<Provider>("netbird");
  const [target, setTarget] = useState("");
  const [snapshot, setSnapshot] = useState<VpnStatus | null>(null);
  const [pending, setPending] = useState(false);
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
        setSynced(new Date().toLocaleTimeString());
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
      setError("Revocation not confirmed. " + String(cause));
      setStale(true);
    } finally {
      setRevoking(undefined);
    }
  }

  async function share() {
    if (sharing) return;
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
      setError(String(cause));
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
        if (!disposed) setSnapshot(status);
      } catch (cause) {
        if (!disposed) setError(String(cause));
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
    if (
      !connect &&
      !window.confirm("Disconnect this VPN connection? Other applications using it may lose connectivity.")
    )
      return;
    setPending(true);
    setError("");
    try {
      await changeVpn(provider, connect, target.trim());
    } catch (cause) {
      setError(String(cause));
    } finally {
      setPending(false);
    }
  }

  const available = snapshot?.availability === "Client available";
  return (
    <section className="page" hidden={!visible}>
      <header className="page-head">
        <h1>Network</h1>
      </header>
      <section className="project-details grants">
        <h2>Shared access</h2>
        {stale ? (
          <p role="alert" className="notice">
            [!] Could not refresh. Access may still be active. Last sync · {synced || "unknown"}
          </p>
        ) : (
          <p className="muted">
            {synced ? (grants.length ? "Last sync · " : "No active grants · ") + synced : "Checking access…"}
          </p>
        )}
        {grants.map((grant) => (
          <article className="project-details" key={grant.id}>
            <h3>Active grant</h3>
            <p>
              {grant.peer} · Expires {new Date(grant.expires_ms).toLocaleTimeString()}
            </p>
            {presenting ? (
              <p>Private preview hidden while presenting.</p>
            ) : (
              <details>
                <summary>Reveal private link and QR</summary>
                <img
                  width="180"
                  height="180"
                  alt="QR code for this private preview"
                  src={"data:image/svg+xml," + encodeURIComponent(grant.qr_svg)}
                />
                <p>
                  <input
                    value={grant.url}
                    readOnly
                    aria-label="Private preview link"
                    className="project-search"
                    onFocus={(event) => event.target.select()}
                  />
                </p>
                <div className="row wrap">
                  <button
                    onClick={() =>
                      void navigator.clipboard
                        .writeText(grant.url)
                        .catch(() => setError("Select the link and copy it manually."))
                    }
                  >
                    Copy private link
                  </button>
                </div>
              </details>
            )}
            <button aria-busy={revoking === grant.id} disabled={!!revoking} onClick={() => void revoke(grant.id)}>
              {revoking === grant.id ? "Revoking…" : "Revoke access"}
            </button>
          </article>
        ))}
      </section>
      <div className="row wrap">
        <label className="row">
          Provider{" "}
          <select
            disabled={pending}
            value={provider}
            onChange={(event) => {
              setProvider(event.target.value as Provider);
              setTarget("");
              setSnapshot(null);
              setError("");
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
          Refresh
        </button>
      </div>
      <p role="status" data-working={pending || (!snapshot && !error) || undefined}>
        {pending
          ? "Waiting for VPN client…"
          : (snapshot?.availability ?? (error ? "Client status unknown" : "Checking client…"))}
      </p>
      {error && (
        <p className="notice" role="alert">
          {error}
        </p>
      )}
      <section className="project-details">
        <h2>This workstation</h2>
        <p>{snapshot?.host_status ?? "Connection unknown"}</p>
        {provider !== "netbird" && (
          <label className="row wrap">
            {provider === "zerotier" ? "Network ID" : "Headscale server (optional)"}
            <input value={target} disabled={pending} onChange={(event) => setTarget(event.target.value)} />
          </label>
        )}
        <div className="row wrap">
          <button
            disabled={!available || pending || (provider === "zerotier" && !target.trim())}
            onClick={() => void change(true)}
          >
            {provider === "zerotier" ? "Join network" : "Connect"}
          </button>
          <button
            disabled={!available || pending || (provider === "zerotier" && !target.trim())}
            onClick={() => void change(false)}
          >
            {provider === "zerotier" ? "Leave network" : "Disconnect"}
          </button>
        </div>
        {!!snapshot?.networks.length && (
          <ul>
            {snapshot.networks.map((item) => (
              <li key={item.id}>
                <strong>{item.name || item.id}</strong> · {item.status || "Unknown"}
                {item.addresses.length > 0 && " · " + item.addresses.join(", ")}
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="project-details">
        <h2>Observed peers</h2>
        {!!snapshot?.peers.length ? (
          <ul>
            {snapshot.peers.map((item) => (
              <li key={item.id}>
                <strong>{item.name || item.id}</strong> ·{" "}
                {item.online === true ? "Online" : item.online === false ? "Offline" : "Unknown"}
                {item.addresses.length > 0 && " · " + item.addresses.join(", ")}
                {item.last_seen && " · Last seen " + item.last_seen}
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted">No peer information available.</p>
        )}
      </section>
      <section className="project-details">
        <h2>Private previews</h2>
        {candidates.length === 0 ? (
          <p>Start a web profile with a configured readiness check to share it.</p>
        ) : (
          <>
            <div className="profile-fields">
              <label>
                Network{" "}
                <select
                  value={network}
                  onChange={(event) => {
                    setNetwork(event.target.value);
                    setHost("");
                  }}
                >
                  <option value="">Choose VPN network</option>
                  {(snapshot?.networks ?? []).map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name || item.id}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Host address{" "}
                <select value={host} onChange={(event) => setHost(event.target.value)}>
                  <option value="">Choose host address</option>
                  {(activeNetwork?.addresses ?? []).map((address) => (
                    <option key={address} value={stripPrefix(address)}>
                      {address}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Authorized peer{" "}
                <select value={peer} onChange={(event) => setPeer(event.target.value)}>
                  <option value="">Choose observed peer</option>
                  {availablePeers.map((peer) => (
                    <option key={peer.address} value={peer.address}>
                      {peer.name} · {peer.address}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Frontend{" "}
                <select
                  value={front}
                  onChange={(event) => {
                    setFront(event.target.value);
                    if (api === event.target.value) setApi("");
                  }}
                >
                  <option value="">Choose local run</option>
                  {candidates.map((run) => (
                    <option key={run.runId} value={run.runId}>
                      {run.projectName} · :{run.port}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                API route (<code>/api</code>){" "}
                <select value={api} onChange={(event) => setApi(event.target.value)}>
                  <option value="">Use frontend process</option>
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
                Expires in minutes{" "}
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
              disabled={sharing || !network || !host || !peer || !front || duration < 1 || duration > 120}
              onClick={() => void share()}
            >
              Create private link
            </button>
          </>
        )}
      </section>
    </section>
  );
}
