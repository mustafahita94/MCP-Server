export const metadata = {
  title: "workspace-actions-mcp",
  description: "MCP server for Gmail send and Google Docs updates",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
