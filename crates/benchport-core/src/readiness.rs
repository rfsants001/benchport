use serde::{Deserialize, Serialize};
use std::io::{BufRead, BufReader, Write};
use std::net::{Ipv4Addr, SocketAddr, TcpListener, TcpStream};
use std::time::Duration;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Readiness {
    pub port: u16,
    pub marker: String,
    pub http_path: Option<String>,
    pub port_variable: Option<String>,
}

impl Readiness {
    fn address(&self) -> SocketAddr {
        (Ipv4Addr::LOCALHOST, self.port).into()
    }

    pub fn validate(&self) -> Result<(), String> {
        if self.port == 0 || self.marker.trim().is_empty() || self.marker.len() > 1024 {
            return Err("Choose a port and a readiness marker emitted by the process.".into());
        }
        if let Some(path) = &self.http_path {
            if !path.starts_with('/') || path.bytes().any(|byte| !byte.is_ascii_graphic()) {
                return Err(
                    "The health check path must start with / and contain no spaces.".into(),
                );
            }
        }
        if let Some(var) = &self.port_variable {
            if var.is_empty()
                || !var.bytes().enumerate().all(|(index, byte)| {
                    byte == b'_'
                        || byte.is_ascii_alphabetic()
                        || (index > 0 && byte.is_ascii_digit())
                })
            {
                return Err("The port variable name is invalid.".into());
            }
        }
        Ok(())
    }

    pub fn check_available(&self) -> Result<(), String> {
        self.validate()?;
        TcpListener::bind(self.address())
            .map(drop)
            .map_err(|error| format!("Port {} is unavailable on 127.0.0.1: {error}", self.port))
    }

    /// This check must be gated by a marker from the target's own PTY.
    pub fn responds(&self) -> bool {
        let timeout = Duration::from_millis(120);
        let Ok(mut stream) = TcpStream::connect_timeout(&self.address(), timeout) else {
            return false;
        };
        let Some(path) = &self.http_path else {
            return true;
        };
        if stream.set_read_timeout(Some(timeout)).is_err()
            || stream.set_write_timeout(Some(timeout)).is_err()
        {
            return false;
        }
        if write!(
            stream,
            "GET {path} HTTP/1.1\r\nHost: 127.0.0.1:{}\r\nConnection: close\r\n\r\n",
            self.port
        )
        .is_err()
        {
            return false;
        }
        // Read at most one bounded response line.
        let reader = BufReader::new(stream);
        let mut line = String::new();
        if std::io::Read::take(reader, 256)
            .read_line(&mut line)
            .is_err()
        {
            return false;
        }
        line.starts_with("HTTP/1.")
            && line
                .split_whitespace()
                .nth(1)
                .and_then(|code| code.parse::<u16>().ok())
                .is_some_and(|code| (200..300).contains(&code))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_conflict_and_observes_http_status() {
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        let probe = Readiness {
            port: listener.local_addr().unwrap().port(),
            marker: "started".into(),
            http_path: Some("/health".into()),
            port_variable: None,
        };
        assert!(probe.check_available().is_err());
        let worker = std::thread::spawn(move || {
            let (mut connection, _) = listener.accept().unwrap();
            let mut request = String::new();
            BufReader::new(&mut connection)
                .read_line(&mut request)
                .unwrap();
            assert!(request.starts_with("GET /health "));
            connection
                .write_all(b"HTTP/1.1 204 No Content\r\n\r\n")
                .unwrap();
        });
        assert!(probe.responds());
        worker.join().unwrap();
    }
}
