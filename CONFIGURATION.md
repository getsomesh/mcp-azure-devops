# Azure DevOps MCP Server Configuration Guide

## Getting Azure DevOps Configuration Values

### 1. Organization URL
- **Visual Studio URL**: `https://yourorg.visualstudio.com`
- **Dev Azure URL**: `https://dev.azure.com/yourorg`
- Use whichever URL format your organization uses

### 2. Personal Access Token (PAT)
1. Sign in to Azure DevOps
2. Click your profile picture → **Personal access tokens**
3. Click **+ New Token**
4. Configure:
   - **Name**: `MCP Server Token`
   - **Organization**: Select your organization
   - **Expiration**: Choose appropriate duration
   - **Scopes**: Select **Custom defined**
   - **Required Permissions**:
     - Code: Read & Write
     - Build: Read
     - Project and Team: Read
5. Click **Create**
6. **IMPORTANT**: Copy the token immediately (you won't see it again)

### 3. Project Name
- Navigate to your Azure DevOps organization
- Find your project name in the project list
- Use the exact project name (case-sensitive)

## Environment Setup

### Option 1: .env File (Recommended for Development)
```bash
cp .env.example .env
```

Edit `.env`:
```
AZURE_DEVOPS_ORG_URL=https://yourorg.visualstudio.com
AZURE_DEVOPS_PAT=your-personal-access-token-here
AZURE_DEVOPS_PROJECT=your-default-project-name
```

### Option 2: System Environment Variables
```bash
# Windows
set AZURE_DEVOPS_ORG_URL=https://yourorg.visualstudio.com
set AZURE_DEVOPS_PAT=your-personal-access-token-here
set AZURE_DEVOPS_PROJECT=your-default-project-name

# Linux/macOS
export AZURE_DEVOPS_ORG_URL=https://yourorg.visualstudio.com
export AZURE_DEVOPS_PAT=your-personal-access-token-here
export AZURE_DEVOPS_PROJECT=your-default-project-name
```

## AWS Q MCP Configuration

Add to your MCP client configuration file:

```json
{
  "mcpServers": {
    "azure-devops": {
      "command": "node",
      "args": ["path/to/mcp-azure-devops/dist/index.js"],
      "env": {
        "AZURE_DEVOPS_ORG_URL": "https://yourorg.visualstudio.com",
        "AZURE_DEVOPS_PAT": "your-personal-access-token",
        "AZURE_DEVOPS_PROJECT": "your-default-project-name"
      }
    }
  }
}
```

## Security Best Practices

1. **Never commit PAT tokens** to version control
2. **Use minimum required permissions** for PAT tokens
3. **Rotate PAT tokens regularly** (every 90 days recommended)
4. **Use scoped tokens** for specific projects only
5. **Store tokens securely** using environment variables or secure vaults

## Repository Search Feature

The server now supports searching across all projects:

1. **Search repositories**: Use `search_repositories` tool with a query
2. **Auto-discovery**: `checkout_branch` will search across projects if repository not found in default project
3. **Cross-project access**: Specify project name in checkout_branch or let it auto-discover

### Example Usage:
- Search: `search_repositories` with query "api"
- Checkout: `checkout_branch` will find "MyRepo" across all accessible projects

## Troubleshooting

### Common Issues:
- **Authentication Failed**: Check PAT token permissions and expiration
- **Repository Not Found**: Use `search_repositories` to find the correct repository name
- **Invalid Path**: Ensure local paths are absolute and accessible
- **Cross-project Access**: Ensure PAT has permissions for all projects you want to access

### Testing Configuration:
```bash
npm run build
npm start
```

The server will fail to start if configuration is invalid, showing specific error messages.