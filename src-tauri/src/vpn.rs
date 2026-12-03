use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::io::Read;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Provider {
    Netbird,
    Zerotier,
    Headscale,
}

impl Provider {
    fn executable(self) -> &'static str {
        match self {
            Self::Netbird => "netbird",
            Self::Zerotier => "zerotier-cli",
            Self::Headscale => "tailscale",
        }
    }
}

#[derive(Serialize)]
pub struct Network {
    pub id: String,
    pub name: String,
    pub status: String,
    pub addresses: Vec<String>,
}
#[derive(Serialize)]
pub struct Peer {
    pub id: String,
    pub name: String,
    pub online: Option<bool>,
    pub addresses: Vec<String>,
    pub last_seen: Option<String>,
}
#[derive(Serialize)]
pub struct VpnStatus {
    pub availability: String,
    pub host_status: Option<String>,
    pub networks: Vec<Network>,
    pub peers: Vec<Peer>,
}

fn text(value: &Value, key: &str) -> String {
    value[key].as_str().unwrap_or_default().to_owned()
}
fn optional_text(value: &Value, key: &str) -> Option<String> {
    value[key]
        .as_str()
        .filter(|item| !item.is_empty() && !item.starts_with("0001-"))
        .map(str::to_owned)
}
fn addresses(value: &Value) -> Vec<String> {
    value
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .map(str::to_owned)
        .collect()
}
fn set_availability(error: &str) -> VpnStatus {
    VpnStatus {
        availability: error.to_owned(),
        host_status: None,
        networks: Vec::new(),
        peers: Vec::new(),
    }
}

fn command(provider: Provider, args: &[&str], timeout: Duration) -> Result<String, &'static str> {
    let mut process = Command::new(provider.executable())
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|error| {
            if error.kind() == std::io::ErrorKind::NotFound {
                "Client missing"
            } else {
                "Client unavailable"
            }
        })?;
    let Some(stdout) = process.stdout.take() else {
        return Err("Client output unavailable");
    };
    let reader = std::thread::spawn(move || {
        let mut stdout = stdout.take(2 * 1024 * 1024);
        let mut output = String::new();
        stdout.read_to_string(&mut output).map(|_| output)
    });
    let deadline = Instant::now() + timeout;
    loop {
        match process.try_wait() {
            Ok(Some(exit)) => {
                if !exit.success() {
                    return Err("Client rejected the request or needs permission");
                }
                return reader
                    .join()
                    .ok()
                    .and_then(Result::ok)
                    .ok_or("Client output unavailable");
            }
            Ok(None) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(30)),
            _ => {
                let _ = process.kill();
                let _ = process.wait();
                return Err("Client did not respond in time");
            }
        }
    }
}

fn status_json(provider: Provider, args: &[&str]) -> Result<Value, &'static str> {
    let raw = command(provider, args, Duration::from_secs(4))?;
    serde_json::from_str(&raw).map_err(|_| "Unsupported response from client")
}

pub fn inspect(provider: Provider) -> VpnStatus {
    let result = match provider {
        Provider::Netbird => {
            status_json(provider, &["status", "--json"]).map(|value| parse_netbird(&value))
        }
        Provider::Headscale => {
            status_json(provider, &["status", "--json"]).map(|value| parse_tailscale(&value))
        }
        Provider::Zerotier => status_json(provider, &["-j", "status"]).map(|value| {
            let networks = status_json(provider, &["-j", "listnetworks"]).unwrap_or(Value::Null);
            let peers = status_json(provider, &["-j", "listpeers"]).unwrap_or(Value::Null);
            parse_zerotier(&value, &networks, &peers)
        }),
    };
    result.unwrap_or_else(set_availability)
}

fn parse_netbird(value: &Value) -> VpnStatus {
    let mut result = set_availability("Client available");
    let address = text(value, "netbirdIp");
    result.host_status = value["management"]["connected"].as_bool().map(|connected| {
        if connected {
            "Connected"
        } else {
            "Disconnected"
        }
        .to_owned()
    });
    if !address.is_empty() {
        result.networks.push(Network {
            id: "netbird".to_owned(),
            name: "Active NetBird profile".to_owned(),
            status: result
                .host_status
                .clone()
                .unwrap_or_else(|| "Unknown".into()),
            addresses: vec![address],
        });
    }
    for item in value["peers"]["details"].as_array().into_iter().flatten() {
        let name = text(item, "fqdn");
        let address = text(item, "netbirdIp");
        if name.is_empty() && address.is_empty() {
            continue;
        }
        let online = match item["status"].as_str() {
            Some("Connected") => Some(true),
            Some("Disconnected") => Some(false),
            _ => None,
        };
        result.peers.push(Peer {
            id: address.clone(),
            name,
            online,
            addresses: vec![address],
            last_seen: optional_text(item, "lastWireguardHandshake"),
        });
    }
    result
}

fn parse_tailscale(value: &Value) -> VpnStatus {
    let mut result = set_availability("Client available");
    result.host_status = optional_text(value, "BackendState");
    let network = &value["CurrentTailnet"];
    if let Some(name) = optional_text(network, "Name") {
        result.networks.push(Network {
            id: text(network, "StableID"),
            name,
            status: result
                .host_status
                .clone()
                .unwrap_or_else(|| "Unknown".into()),
            addresses: addresses(&value["TailscaleIPs"]),
        });
    }
    for (key, item) in value["Peer"].as_object().into_iter().flatten() {
        result.peers.push(Peer {
            id: optional_text(item, "ID").unwrap_or_else(|| key.clone()),
            name: text(item, "HostName"),
            online: item["Online"].as_bool(),
            addresses: addresses(&item["TailscaleIPs"]),
            last_seen: optional_text(item, "LastSeen"),
        });
    }
    result
}

fn parse_zerotier(host: &Value, networks: &Value, peers: &Value) -> VpnStatus {
    let mut result = set_availability("Client available");
    result.host_status = host["online"]
        .as_bool()
        .map(|online| if online { "Online" } else { "Offline" }.to_owned());
    for item in networks.as_array().into_iter().flatten() {
        let id = optional_text(item, "id").or_else(|| optional_text(item, "nwid"));
        if let Some(id) = id {
            result.networks.push(Network {
                id,
                name: text(item, "name"),
                status: text(item, "status"),
                addresses: addresses(&item["assignedAddresses"]),
            });
        }
    }
    for item in peers.as_array().into_iter().flatten() {
        if item["role"].as_str() != Some("LEAF") {
            continue;
        }
        if let Some(id) = optional_text(item, "address") {
            result.peers.push(Peer {
                id: id.clone(),
                name: id,
                online: None,
                addresses: Vec::new(),
                last_seen: None,
            });
        }
    }
    result
}

pub fn change(provider: Provider, connect: bool, target: &str) -> Result<(), String> {
    let server;
    let args = match provider {
        Provider::Netbird => {
            if connect {
                vec!["up"]
            } else {
                vec!["down"]
            }
        }
        Provider::Zerotier => {
            if target.len() != 16 || !target.bytes().all(|byte| byte.is_ascii_hexdigit()) {
                return Err("Enter the ZeroTier network ID (16 hexadecimal characters).".into());
            }
            vec![if connect { "join" } else { "leave" }, target]
        }
        Provider::Headscale if connect && !target.is_empty() => {
            if !target.starts_with("https://")
                || target.bytes().any(|byte| !byte.is_ascii_graphic())
            {
                return Err("Enter the HTTPS URL of your Headscale server.".into());
            }
            server = format!("--login-server={target}");
            vec!["login", server.as_str()]
        }
        Provider::Headscale => {
            if connect {
                vec!["up"]
            } else {
                vec!["down"]
            }
        }
    };
    command(provider, &args, Duration::from_secs(20))
        .map(|_| ())
        .map_err(str::to_owned)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn maps_network_membership_separately_from_observed_peers() {
        let status = parse_zerotier(
            &json!({"online": true}),
            &json!([{"id":"1234567890abcdef","status":"ACCESS_DENIED","assignedAddresses":[]}]),
            &json!([{"address":"infrastructure","role":"PLANET"},{"address":"device","role":"LEAF"}]),
        );
        assert_eq!(status.host_status.as_deref(), Some("Online"));
        assert_eq!(status.networks[0].status, "ACCESS_DENIED");
        assert_eq!(status.peers.len(), 1);
        assert_eq!(status.peers[0].online, None);
    }
}
