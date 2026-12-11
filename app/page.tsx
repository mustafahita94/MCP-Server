export default function HomePage() {
  return (
    <main style={{ fontFamily: "system-ui", padding: "2rem", lineHeight: 1.5 }}>
      <h1>workspace-actions-mcp</h1>
      <p>Hosted MCP HTTP endpoint:</p>
      <ul>
        <li>
          <code>/mcp</code>
        </li>
        <li>
          <code>/healthz</code>
        </li>
        <li>
          <code>/.well-known/oauth-protected-resource</code>
        </li>
      </ul>
      <p>See <code>deployment-plan.md</code> for setup.</p>
    </main>
  );
}
