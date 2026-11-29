//! Keeps the machine linked into the desktop app's own T3 server, so agents on this computer
//! can work on it (`delegate_task`, the thread tools) with nothing to set up. The link goes
//! through the proxy, like T3 Code itself: a linked machine always answers and wakes when used.
//! Also mints one-time T3 Connect pairing links and `t3 environment link` commands so other
//! already-linked devices can connect to this machine too.

use super::{MachineRuntime, Power};
use anyhow::{bail, Result};
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::time::Duration;

/// The ceiling for what agents here may do there. A call is still held to the mode of the
/// thread it comes from, and the machine is there to run agents unattended.
const ACCESS: &str = "full-access";
/// What a pairing code must carry for linked-environment agent access.
const SCOPES: &[&str] = &["orchestration:read", "orchestration:operate", "settings:write", "source-control:write"];
/// Default scopes granted by `t3 pair` so another device's T3 Code client gets full access
/// when pasting a `/pair#token=...` link in Settings → Environments → Add or Add route.
const PAIR_SCOPES: &[&str] = &[
    "orchestration:read",
    "orchestration:operate",
    "settings:write",
    "providers:manage",
    "environment:maintain",
    "preview:operate",
    "diagnostics:read",
    "terminal:read",
    "terminal:operate",
    "source-control:write",
    "filesystem:read",
    "filesystem:write",
    "relay:read",
    "access:read",
    "access:write",
    "relay:write",
];
/// T3 links last 30 days and cannot be refreshed: a new one replaces it this long before.
const RENEW_BEFORE: chrono::TimeDelta = chrono::TimeDelta::days(7);
/// One-time pairing link lifetime (15 minutes, matching T3 / InstaADE).
pub const HANDOFF_LINK_TTL_SECS: u64 = 15 * 60;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum PairingKind {
    /// `https://<connect-host>/pair#token=<code>` for T3 Code → Settings → Environments → Add / Add route.
    PairUrl,
    /// `t3 environment link https://<connect-host> --pairing-code <code> --access full-access` for another device's CLI.
    CliCommand,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HandoffLink {
    pub value: String,
    pub masked: String,
    pub expires_in_secs: u64,
}

impl MachineRuntime {
    /// Links the running machine, unless it is linked for a while yet (with its current routes)
    /// or the user keeps linked environments off in T3 Code.
    pub async fn ensure_linked(&self) -> Result<()> {
        let _link = self.peer_link_operation.lock().await;
        let t3 = &self.shared.t3;
        if self.power() == Power::Missing || !t3.links_enabled() {
            return Ok(());
        }
        let record = self.record();
        let connect_url = self.handoff_status().address;
        let renew_at = chrono::Utc::now() + RENEW_BEFORE;
        let existing = t3.links().await?;
        if !needs_link_refresh(&existing, &record.environment_id, connect_url.as_deref(), renew_at) {
            return Ok(());
        }
        let code = self.pairing_code("t3agent37 link", SCOPES, None).await?;
        let local_url = format!("http://localhost:{}", record.local_port);
        let extra: Vec<&str> = connect_url.as_deref().into_iter().collect();
        t3.link(&local_url, &extra, &code, ACCESS).await?;
        tracing::info!("linked {} into T3 Code", self.id());
        Ok(())
    }

    /// Mints a fresh one-time pairing link or `t3 environment link` command for this machine's
    /// T3 Connect address so another already-linked device can pair with it.
    pub async fn handoff_link(&self, kind: PairingKind, target_label: Option<&str>) -> Result<HandoffLink> {
        if self.power() == Power::Missing {
            bail!("This machine has been deleted.");
        }
        if !self.record().connect && self.handoff_status().address.is_none() {
            bail!("Turn on T3 Connect first so other devices can reach this machine.");
        }
        self.ensure_awake().await?;
        let address = match self.handoff_status().address {
            Some(addr) => addr,
            None => {
                self.refresh_connect().await;
                self.handoff_status().address.ok_or_else(|| {
                    anyhow::anyhow!("T3 Connect address is not ready yet. Check connection and try again.")
                })?
            }
        };
        let label = pairing_label(kind, target_label);
        let scopes = match kind {
            PairingKind::PairUrl => PAIR_SCOPES,
            PairingKind::CliCommand => SCOPES,
        };
        let code = self.pairing_code(&label, scopes, Some(HANDOFF_LINK_TTL_SECS)).await?;
        Ok(format_handoff_link(&address, &code, kind))
    }

    /// A one-time code from the machine's server that lets a T3 client or server link to it.
    async fn pairing_code(&self, label: &str, scopes: &[&str], ttl_secs: Option<u64>) -> Result<String> {
        #[derive(Deserialize)]
        struct Pairing {
            credential: String,
        }
        let mut body = json!({"label": label, "scopes": scopes});
        if let Some(ttl) = ttl_secs {
            body["ttlSeconds"] = json!(ttl);
        }
        let pairing: Pairing = self
            .shared
            .http
            .post(format!("{}/api/auth/pairing-token", self.upstream_url()))
            .headers(self.edge_headers())
            .bearer_auth(self.upstream_token())
            .json(&body)
            .timeout(Duration::from_secs(10))
            .send()
            .await?
            .error_for_status()?
            .json()
            .await?;
        Ok(pairing.credential)
    }
}

fn needs_link_refresh(
    links: &[crate::t3desktop::Link],
    environment_id: &str,
    connect_url: Option<&str>,
    renew_at: chrono::DateTime<chrono::Utc>,
) -> bool {
    let Some(link) = links.iter().find(|l| l.environment_id == environment_id) else {
        return true;
    };
    if link.expires_at <= renew_at {
        return true;
    }
    if let Some(connect_url) = connect_url {
        let want = connect_url.trim_end_matches('/');
        if !link.urls.iter().any(|u| u.trim_end_matches('/') == want) {
            return true;
        }
    }
    false
}

fn pairing_label(kind: PairingKind, target_label: Option<&str>) -> String {
    let clean = target_label.map(str::trim).filter(|s| !s.is_empty());
    match (kind, clean) {
        (PairingKind::PairUrl, Some(target)) => format!("t3agent37 pair ({target})"),
        (PairingKind::PairUrl, None) => "t3agent37 pair".to_owned(),
        (PairingKind::CliCommand, Some(target)) => format!("t3agent37 link ({target})"),
        (PairingKind::CliCommand, None) => "t3agent37 link (other device)".to_owned(),
    }
}

fn format_handoff_link(address: &str, code: &str, kind: PairingKind) -> HandoffLink {
    let base = address.trim_end_matches('/');
    match kind {
        PairingKind::PairUrl => HandoffLink {
            value: format!("{base}/pair#token={code}"),
            masked: format!("{base}/pair#token=••••••"),
            expires_in_secs: HANDOFF_LINK_TTL_SECS,
        },
        PairingKind::CliCommand => HandoffLink {
            value: format!("t3 environment link {base} --pairing-code {code} --access {ACCESS}"),
            masked: format!("t3 environment link {base} --pairing-code •••••• --access {ACCESS}"),
            expires_in_secs: HANDOFF_LINK_TTL_SECS,
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::t3desktop::Link;

    #[test]
    fn formats_pair_url_and_cli_command_with_masked_secret() {
        let pair = format_handoff_link("https://box.t3coderelay.com/", "sec_123", PairingKind::PairUrl);
        assert_eq!(pair.value, "https://box.t3coderelay.com/pair#token=sec_123");
        assert_eq!(pair.masked, "https://box.t3coderelay.com/pair#token=••••••");
        assert_eq!(pair.expires_in_secs, HANDOFF_LINK_TTL_SECS);

        let cli = format_handoff_link("https://box.t3coderelay.com", "sec_456", PairingKind::CliCommand);
        assert_eq!(
            cli.value,
            "t3 environment link https://box.t3coderelay.com --pairing-code sec_456 --access full-access"
        );
        assert_eq!(
            cli.masked,
            "t3 environment link https://box.t3coderelay.com --pairing-code •••••• --access full-access"
        );
    }

    #[test]
    fn refreshes_local_link_when_connect_route_is_missing() {
        let now = chrono::Utc::now();
        let future = now + chrono::TimeDelta::days(20);
        let renew_at = now + RENEW_BEFORE;
        let links = vec![Link {
            environment_id: "env-1".into(),
            label: Some("devbox".into()),
            urls: vec!["http://localhost:47731".into()],
            access: Some("full-access".into()),
            status: Some("reachable".into()),
            expires_at: future,
        }];
        assert!(!needs_link_refresh(&links, "env-1", None, renew_at));
        assert!(needs_link_refresh(&links, "env-1", Some("https://box.t3coderelay.com"), renew_at));

        let with_connect = vec![Link {
            urls: vec!["http://localhost:47731".into(), "https://box.t3coderelay.com".into()],
            ..links[0].clone()
        }];
        assert!(!needs_link_refresh(&with_connect, "env-1", Some("https://box.t3coderelay.com/"), renew_at));
    }

    #[test]
    fn builds_clean_pairing_labels() {
        assert_eq!(pairing_label(PairingKind::PairUrl, None), "t3agent37 pair");
        assert_eq!(pairing_label(PairingKind::PairUrl, Some("  ubuntu-8gb-hel1-1  ")), "t3agent37 pair (ubuntu-8gb-hel1-1)");
        assert_eq!(pairing_label(PairingKind::CliCommand, Some("ubuntu-8gb-hel1-1")), "t3agent37 link (ubuntu-8gb-hel1-1)");
        assert_eq!(pairing_label(PairingKind::CliCommand, Some("   ")), "t3agent37 link (other device)");
    }
}
