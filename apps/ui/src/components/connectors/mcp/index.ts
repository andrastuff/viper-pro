/**
 * Standard MCP connector UI: add with name + URL (McpConnectDialog), then manage the server's discovered tools
 * (McpToolsDialog), or one click from the connector catalog (McpConnectorCatalog). Mounted from components/plugins/McpHubPlugin.
 */
export { McpConnectDialog, connectorId, connectorProblem, type McpConnectDialogProps } from "./McpConnectDialog";
export { McpToolsDialog } from "./McpToolsDialog";
export { McpLoginButton } from "./McpLoginButton";
export { ServerActions, toolsLabel, type ServerHandlers } from "./ServerActions";
export { McpConnectorCatalog, BrandMark } from "./McpConnectorCatalog";
export { MCP_CATALOG, sameServer, type McpCatalogEntry } from "./catalog";
