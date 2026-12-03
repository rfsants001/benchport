use axum::{
    body::{to_bytes, Body},
    extract::{ConnectInfo, Request, State},
    http::{header, HeaderMap, HeaderName, HeaderValue, StatusCode},
    response::{IntoResponse, Response},
    Router,
};
use benchport_core::{Id, ProcState, Supervisor};
use futures_util::{stream, StreamExt};
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    net::{IpAddr, SocketAddr},
    sync::{Arc, Weak},
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tokio::net::TcpListener;
use tokio_util::sync::CancellationToken;

#[derive(Deserialize)]
pub struct GrantOptions {
    pub provider: crate::vpn::Provider,
    pub network_id: String,
    pub host: IpAddr,
    pub peer: IpAddr,
    pub front_run_id: Id,
    pub api_run_id: Option<Id>,
    pub minutes: u16,
}

#[derive(Clone, Serialize)]
pub struct GrantSummary {
    pub id: Id,
    pub url: String,
    pub qr_svg: String,
    pub peer: IpAddr,
    pub expires_ms: u64,
    pub front_run_id: Id,
    pub api_run_id: Option<Id>,
}

struct Grant {
    summary: GrantSummary,
    cancel: CancellationToken,
}

#[derive(Default)]
pub struct Previews {
    grants: Mutex<HashMap<Id, Grant>>,
}

impl Previews {
    pub fn list(&self) -> Vec<GrantSummary> {
        let mut grants = self.grants.lock();
        grants.retain(|_, grant| !grant.cancel.is_cancelled());
        grants.values().map(|grant| grant.summary.clone()).collect()
    }

    pub fn revoke(&self, id: &Id) {
        if let Some(grant) = self.grants.lock().remove(id) {
            grant.cancel.cancel();
        }
    }

    pub fn revoke_for_run(&self, run: &Id) {
        self.grants.lock().retain(|_, grant| {
            let matches = &grant.summary.front_run_id == run
                || grant.summary.api_run_id.as_ref() == Some(run);
            if matches {
                grant.cancel.cancel();
            }
            !matches
        });
    }

    pub async fn grant(
        &self,
        options: GrantOptions,
        target: u16,
        api: Option<u16>,
        supervisor: Weak<Supervisor>,
    ) -> Result<GrantSummary, String> {
        if !(1..=120).contains(&options.minutes) {
            return Err("Select an access duration from 1 to 120 minutes.".into());
        }
        if self.list().len() >= 10 {
            return Err("Stop a preview before creating another.".into());
        }

        let listener = TcpListener::bind(SocketAddr::new(options.host, 0))
            .await
            .map_err(|error| error.to_string())?;
        let authority = listener
            .local_addr()
            .map_err(|error| error.to_string())?
            .to_string();
        let id = Id::new();
        let token = Id::new().to_string();
        let url = format!("http://{authority}/open/{token}");
        let qr_svg = qrcode::QrCode::new(url.as_bytes())
            .map_err(|error| error.to_string())?
            .render::<qrcode::render::svg::Color>()
            .min_dimensions(220, 220)
            .build();
        let lifetime = Duration::from_secs(u64::from(options.minutes) * 60);
        let expires_ms = (SystemTime::now() + lifetime)
            .duration_since(UNIX_EPOCH)
            .map_err(|error| error.to_string())?
            .as_millis() as u64;
        let summary = GrantSummary {
            id: id.clone(),
            url,
            qr_svg,
            peer: options.peer,
            expires_ms,
            front_run_id: options.front_run_id,
            api_run_id: options.api_run_id,
        };
        let client = reqwest::Client::builder()
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .connect_timeout(Duration::from_secs(3))
            .timeout(Duration::from_secs(45))
            .build()
            .map_err(|error| error.to_string())?;
        let cancel = CancellationToken::new();
        let access = Arc::new(Access {
            authority,
            token,
            peer: options.peer,
            target,
            api,
            client,
            cookie: format!("benchport_{}", id.as_str().replace('-', "")),
            cancel: cancel.clone(),
        });

        self.grants.lock().insert(
            id,
            Grant {
                summary: summary.clone(),
                cancel: cancel.clone(),
            },
        );
        let routes = Router::new()
            .fallback(handle)
            .with_state(Arc::clone(&access));
        let front_run_id = summary.front_run_id.clone();
        let api_run_id = summary.api_run_id.clone();
        let validity = cancel.clone();
        tokio::spawn(async move {
            let deadline = tokio::time::Instant::now() + lifetime;
            loop {
                tokio::select! {
                    _ = validity.cancelled() => break,
                    _ = tokio::time::sleep_until(deadline) => { validity.cancel(); break; },
                    _ = tokio::time::sleep(Duration::from_millis(500)) => {
                        let live = supervisor.upgrade().is_some_and(|owner|
                            matches!(owner.state(&front_run_id), Some(ProcState::Running)) &&
                            api_run_id.as_ref().is_none_or(|id| matches!(owner.state(id), Some(ProcState::Running))));
                        if !live { validity.cancel(); break; }
                    }
                }
            }
        });
        tokio::spawn(async move {
            let _ = axum::serve(
                listener,
                routes.into_make_service_with_connect_info::<SocketAddr>(),
            )
            .with_graceful_shutdown(cancel.clone().cancelled_owned())
            .await;
            cancel.cancel();
        });
        Ok(summary)
    }
}

struct Access {
    authority: String,
    token: String,
    cookie: String,
    peer: IpAddr,
    target: u16,
    api: Option<u16>,
    client: reqwest::Client,
    cancel: CancellationToken,
}

fn hop_header(name: &HeaderName, headers: &HeaderMap) -> bool {
    matches!(
        name.as_str(),
        "connection"
            | "keep-alive"
            | "proxy-authenticate"
            | "proxy-authorization"
            | "proxy-connection"
            | "te"
            | "trailers"
            | "trailer"
            | "transfer-encoding"
            | "upgrade"
    ) || headers.get_all(header::CONNECTION).iter().any(|value| {
        value.to_str().is_ok_and(|list| {
            list.split(',')
                .any(|token| token.trim().eq_ignore_ascii_case(name.as_str()))
        })
    })
}

fn auth_cookie(access: &Access, headers: &HeaderMap) -> (bool, String) {
    let auth = format!("{}={}", access.cookie, access.token);
    let mut matched = false;
    let mut app_cookies = Vec::new();
    for value in headers
        .get_all(header::COOKIE)
        .iter()
        .filter_map(|h| h.to_str().ok())
    {
        for cookie in value.split(';').map(str::trim) {
            if cookie.starts_with("benchport_") {
                matched |= cookie == auth;
            } else if !cookie.is_empty() {
                app_cookies.push(cookie);
            }
        }
    }
    (matched, app_cookies.join("; "))
}

fn private_headers(headers: &mut HeaderMap) {
    headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    headers.insert(
        header::REFERRER_POLICY,
        HeaderValue::from_static("no-referrer"),
    );
}

fn reply(status: StatusCode, message: &'static str) -> Response {
    let mut response = (status, message).into_response();
    private_headers(response.headers_mut());
    response
}

async fn handle(
    State(access): State<Arc<Access>>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    request: Request,
) -> Response {
    if access.cancel.is_cancelled() {
        return reply(StatusCode::GONE, "Preview expired.");
    }
    if peer.ip() != access.peer
        || request
            .headers()
            .get(header::HOST)
            .is_none_or(|host| host != access.authority.as_str())
    {
        return reply(StatusCode::FORBIDDEN, "Device not authorized.");
    }
    let method = request.method().clone();
    let path = request.uri().path();
    if method == axum::http::Method::GET && path == format!("/open/{}", access.token) {
        let mut response = reply(StatusCode::SEE_OTHER, "Opening private preview.");
        let headers = response.headers_mut();
        headers.insert(header::LOCATION, HeaderValue::from_static("/"));
        let cookie = format!(
            "{}={}; Path=/; HttpOnly; SameSite=Lax",
            access.cookie, access.token
        );
        if let Ok(value) = HeaderValue::from_str(&cookie) {
            headers.insert(header::SET_COOKIE, value);
        }
        return response;
    }
    let (authorized, cookies) = auth_cookie(&access, request.headers());
    if !authorized {
        return reply(
            StatusCode::FORBIDDEN,
            "Open the link supplied by the workstation.",
        );
    }
    if !["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"].contains(&method.as_str())
        || request.headers().contains_key(header::UPGRADE)
    {
        return reply(
            StatusCode::METHOD_NOT_ALLOWED,
            "This preview supports HTTP requests.",
        );
    }
    let preview_origin = format!("http://{}", access.authority);
    if !method.is_safe()
        && request
            .headers()
            .get(header::ORIGIN)
            .is_some_and(|origin| origin != preview_origin.as_str())
    {
        return reply(StatusCode::FORBIDDEN, "Untrusted request origin.");
    }
    let port = if path == "/api" || path.starts_with("/api/") {
        access.api.unwrap_or(access.target)
    } else {
        access.target
    };
    let uri = request
        .uri()
        .path_and_query()
        .map_or("/", |path| path.as_str());
    if !uri.starts_with('/') {
        return reply(StatusCode::BAD_REQUEST, "Invalid path.");
    }
    let upstream_origin = format!("http://127.0.0.1:{port}");
    let mut upstream = access
        .client
        .request(method, format!("{upstream_origin}{uri}"));
    for (name, value) in request.headers() {
        let skip = hop_header(name, request.headers())
            || name.as_str().starts_with("x-forwarded-")
            || matches!(
                name.as_str(),
                "host" | "cookie" | "origin" | "forwarded" | "referer" | "content-length"
            );
        if !skip {
            upstream = upstream.header(name.clone(), value.clone());
        }
    }
    if request.headers().contains_key(header::ORIGIN) {
        upstream = upstream.header(header::ORIGIN, &upstream_origin);
    }
    if !cookies.is_empty() {
        upstream = upstream.header(header::COOKIE, cookies);
    }
    let body = tokio::select! {
        _ = access.cancel.cancelled() => return reply(StatusCode::GONE, "Preview expired."),
        data = to_bytes(request.into_body(), 8 * 1024 * 1024) => match data {
            Ok(data) => data,
            Err(_) => return reply(StatusCode::PAYLOAD_TOO_LARGE, "Request exceeds preview limit."),
        },
    };
    let response = tokio::select! {
        _ = access.cancel.cancelled() => return reply(StatusCode::GONE, "Preview expired."),
        result = upstream.body(body).send() => match result {
            Ok(response) => response,
            Err(_) => return reply(StatusCode::BAD_GATEWAY, "Local process did not respond."),
        },
    };

    let mut headers = HeaderMap::new();
    for (name, value) in response.headers() {
        if hop_header(name, response.headers()) || name == header::CONTENT_LENGTH {
            continue;
        }
        if name == header::LOCATION {
            if let Ok(location) = value.to_str() {
                if let Some(relative) = location
                    .strip_prefix(&upstream_origin)
                    .filter(|url| url.starts_with('/'))
                {
                    if let Ok(relative) = HeaderValue::from_str(relative) {
                        headers.append(name, relative);
                        continue;
                    }
                }
            }
        }
        if name == header::SET_COOKIE
            && value
                .to_str()
                .is_ok_and(|cookie| cookie.starts_with("benchport_"))
        {
            continue;
        }
        headers.append(name, value.clone());
    }
    private_headers(&mut headers);
    let status = response.status();
    let cancel = access.cancel.clone();
    let stream = stream::unfold(
        (response.bytes_stream(), cancel),
        |(mut body, cancel)| async move {
            let next = tokio::select! {
                biased;
                _ = cancel.cancelled() => None,
                data = body.next() => data,
            };
            next.map(|chunk| (chunk, (body, cancel)))
        },
    );
    (status, headers, Body::from_stream(stream)).into_response()
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::routing::{get, post};
    use std::net::Ipv4Addr;

    #[tokio::test]
    async fn preview_routes_api_and_requires_selected_peer_token_and_origin() {
        async fn serve(routes: Router) -> (u16, tokio::task::JoinHandle<()>) {
            let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await.unwrap();
            let port = listener.local_addr().unwrap().port();
            (
                port,
                tokio::spawn(async move { axum::serve(listener, routes).await.unwrap() }),
            )
        }

        let (front, front_task) =
            serve(Router::new().route("/", get(|| async { "preview page" }))).await;
        let (api, api_task) =
            serve(Router::new().route("/api/orders", post(|body: String| async move { body })))
                .await;
        let origin = "http://127.0.0.1:9000";
        let cancel = CancellationToken::new();
        let access = Arc::new(Access {
            authority: "127.0.0.1:9000".to_owned(),
            token: "mobile-token".to_owned(),
            cookie: "benchport_grant".to_owned(),
            peer: Ipv4Addr::new(127, 0, 0, 2).into(),
            target: front,
            api: Some(api),
            client: reqwest::Client::builder().no_proxy().build().unwrap(),
            cancel: cancel.clone(),
        });
        let selected = SocketAddr::from(([127, 0, 0, 2], 45000));
        let wrong = SocketAddr::from(([127, 0, 0, 3], 45000));
        let request =
            |method: &str, url: &str, cookie: Option<&str>, origin: Option<&str>, body| {
                let mut builder = Request::builder()
                    .method(method)
                    .uri(url)
                    .header(header::HOST, "127.0.0.1:9000");
                if let Some(cookie) = cookie {
                    builder = builder.header(header::COOKIE, cookie);
                }
                if let Some(origin) = origin {
                    builder = builder.header(header::ORIGIN, origin);
                }
                builder.body(Body::from(body)).unwrap()
            };
        let unauthorized = handle(
            State(access.clone()),
            ConnectInfo(wrong),
            request("GET", "/open/mobile-token", None, None, ""),
        )
        .await;
        assert_eq!(unauthorized.status(), StatusCode::FORBIDDEN);
        let no_cookie = handle(
            State(access.clone()),
            ConnectInfo(selected),
            request("GET", "/", None, None, ""),
        )
        .await;
        assert_eq!(no_cookie.status(), StatusCode::FORBIDDEN);
        let opened = handle(
            State(access.clone()),
            ConnectInfo(selected),
            request("GET", "/open/mobile-token", None, None, ""),
        )
        .await;
        assert_eq!(opened.status(), StatusCode::SEE_OTHER);
        let cookie = opened.headers()[header::SET_COOKIE]
            .to_str()
            .unwrap()
            .split(';')
            .next()
            .unwrap();
        let frontend = handle(
            State(access.clone()),
            ConnectInfo(selected),
            request("GET", "/", Some(cookie), None, ""),
        )
        .await;
        assert_eq!(
            to_bytes(frontend.into_body(), 512).await.unwrap(),
            "preview page"
        );
        let denied = handle(
            State(access.clone()),
            ConnectInfo(selected),
            request(
                "POST",
                "/api/orders",
                Some(cookie),
                Some("https://another.test"),
                "test order",
            ),
        )
        .await;
        assert_eq!(denied.status(), StatusCode::FORBIDDEN);
        let posted = handle(
            State(access.clone()),
            ConnectInfo(selected),
            request(
                "POST",
                "/api/orders",
                Some(cookie),
                Some(origin),
                "test order",
            ),
        )
        .await;
        assert_eq!(
            to_bytes(posted.into_body(), 512).await.unwrap(),
            "test order"
        );
        let active = handle(
            State(access.clone()),
            ConnectInfo(selected),
            request("GET", "/", Some(cookie), None, ""),
        )
        .await;
        cancel.cancel();
        assert!(to_bytes(active.into_body(), 512).await.unwrap().is_empty());
        let revoked = handle(
            State(access),
            ConnectInfo(selected),
            request("GET", "/", Some(cookie), None, ""),
        )
        .await;
        assert_eq!(revoked.status(), StatusCode::GONE);
        front_task.abort();
        api_task.abort();
    }
}
