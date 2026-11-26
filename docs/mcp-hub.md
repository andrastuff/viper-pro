# External MCP servers

Copy `config/mcp-servers.example.json` to `config/mcp-servers.json` under the configured Viper Pro workspace root.
Set the real URL and tool names, enable the desired entry, and restart core. The example URLs are placeholders.

- Core only loads operator-configured Streamable HTTP servers. An absent config file leaves external integrations disabled.
- `roles` uses `owner` for the operator and `user` for ordinary users. `allow` and `deny` are exact upstream tool names. Deny takes precedence. Running without approval requires an entry in `readOnly` and a matching upstream `readOnlyHint`. A destructive hint requires approval. Operators should put only verified read operations in `readOnly`.
- Use HTTPS. Local anonymous servers may use loopback HTTP. Keep the file free of tokens and credentials.
- `auth.kind: "google"` sends the signed-in account's Google access token to the configured MCP service. Configure this only for a trusted service that accepts Google access tokens for the declared scopes. Each account authorizes those services in Settings → Plugins. Refresh tokens remain encrypted in the Pro database.
- Anonymous Streamable HTTP and Google delegated authorization are available. Generic remote OAuth discovery, vendor-specific authentication and stdio connectors are outside this configuration.
- Discovery filters tools before review by the model. Optional connectors that fail discovery are skipped so built-in tools remain usable. Use `workspace_briefing` to check which integrations are configured and authorized for your account.
