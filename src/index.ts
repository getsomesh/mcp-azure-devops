#!/usr/bin/env node
import dotenv from 'dotenv';
dotenv.config();
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import axios from 'axios';

interface Repository {
  name: string;
  project: string;
  url: string;
}

class AzureDevOpsServer {
  private server: Server;
  private orgUrl: string;
  private pat: string;

  constructor() {
    this.server = new Server(
      { name: 'azure-devops-mcp', version: '1.0.0' }
    );
    
    const orgUrl = process.env.AZURE_DEVOPS_ORG_URL;
    const pat = process.env.AZURE_DEVOPS_PAT;
    
    if (!orgUrl || !pat) {
      throw new Error('Missing required environment variables: AZURE_DEVOPS_ORG_URL, AZURE_DEVOPS_PAT');
    }
    
    this.orgUrl = orgUrl;
    this.pat = pat;
    
    this.setupHandlers();
  }

  private async searchRepositories(query: string): Promise<any> {
    try {
      const response = await axios.get(
        `${this.orgUrl}/_apis/git/repositories?api-version=7.0`,
        {
          headers: {
            'Authorization': `Basic ${Buffer.from(`:${this.pat}`).toString('base64')}`
          }
        }
      );

      const repositories: Repository[] = response.data.value
        .filter((repo: any) => repo.name.toLowerCase().includes(query.toLowerCase()))
        .map((repo: any) => ({
          name: repo.name,
          project: repo.project.name,
          url: repo.remoteUrl
        }));

      if (repositories.length === 0) {
        return {
          content: [{ type: 'text', text: `No repositories found matching '${query}'` }]
        };
      }

      const results = [];
      for (const repo of repositories.slice(0, 3)) {
        let repoInfo = `🔍 **${repo.name}** (Project: ${repo.project})\n   URL: ${repo.url}\n\n`;
        
        // Get branches with latest commits
        try {
          const branchResponse = await axios.get(
            `${this.orgUrl}/${repo.project}/_apis/git/repositories/${repo.name}/refs?filter=heads&api-version=7.0`,
            {
              headers: {
                'Authorization': `Basic ${Buffer.from(`:${this.pat}`).toString('base64')}`
              }
            }
          );

          const branches = branchResponse.data.value.map((ref: any) => ({
            name: ref.name.replace('refs/heads/', ''),
            objectId: ref.objectId
          }));

          const branchInfo = [];
          for (const branch of branches) {
            try {
              const commitResponse = await axios.get(
                `${this.orgUrl}/${repo.project}/_apis/git/repositories/${repo.name}/commits?searchCriteria.itemVersion.version=${branch.name}&$top=1&api-version=7.0`,
                {
                  headers: {
                    'Authorization': `Basic ${Buffer.from(`:${this.pat}`).toString('base64')}`
                  }
                }
              );

              if (commitResponse.data.value.length > 0) {
                const commit = commitResponse.data.value[0];
                branchInfo.push({
                  name: branch.name,
                  lastCommitDate: new Date(commit.author.date),
                  author: commit.author.name
                });
              }
            } catch {
              branchInfo.push({
                name: branch.name,
                lastCommitDate: new Date(0),
                author: 'Unknown'
              });
            }
          }

          branchInfo.sort((a, b) => b.lastCommitDate.getTime() - a.lastCommitDate.getTime());
          
          repoInfo += `   📋 **Branches** (${branches.length} total, latest first):\n`;
          branchInfo.slice(0, 5).forEach(b => {
            repoInfo += `      • ${b.name} - ${b.lastCommitDate.toLocaleString()} by ${b.author}\n`;
          });
        } catch {
          repoInfo += `   📋 **Branches**: Unable to fetch\n`;
        }
        
        // Get latest PROD and QA deployments
        repoInfo += await this.getDeploymentInfo(repo);
        
        results.push(repoInfo);
      }

      return {
        content: [{ type: 'text', text: `Found ${repositories.length} repositories matching '${query}':\n\n${results.join('\n' + '='.repeat(80) + '\n\n')}` }]
      };
    } catch (error) {
      throw new Error('Failed to search repositories');
    }
  }

  private async getRepositoryInfo(repository: string, projectName?: string): Promise<any> {
    try {
      const repo = await this.findRepository(repository, projectName);
      
      const branchResponse = await axios.get(
        `${this.orgUrl}/${repo.project}/_apis/git/repositories/${repo.name}/refs?filter=heads&api-version=7.0`,
        {
          headers: {
            'Authorization': `Basic ${Buffer.from(`:${this.pat}`).toString('base64')}`
          }
        }
      );

      const branches = branchResponse.data.value.map((ref: any) => ({
        name: ref.name.replace('refs/heads/', ''),
        objectId: ref.objectId
      }));

      const branchInfo = [];
      for (const branch of branches) {
        try {
          const commitResponse = await axios.get(
            `${this.orgUrl}/${repo.project}/_apis/git/repositories/${repo.name}/commits?searchCriteria.itemVersion.version=${branch.name}&$top=1&api-version=7.0`,
            {
              headers: {
                'Authorization': `Basic ${Buffer.from(`:${this.pat}`).toString('base64')}`
              }
            }
          );

          if (commitResponse.data.value.length > 0) {
            const commit = commitResponse.data.value[0];
            branchInfo.push({
              name: branch.name,
              lastCommitDate: new Date(commit.author.date),
              lastCommitId: commit.commitId.substring(0, 8),
              author: commit.author.name,
              message: commit.comment
            });
          }
        } catch {
          branchInfo.push({
            name: branch.name,
            lastCommitDate: new Date(0),
            lastCommitId: 'Unknown',
            author: 'Unknown',
            message: 'Unknown'
          });
        }
      }

      branchInfo.sort((a, b) => b.lastCommitDate.getTime() - a.lastCommitDate.getTime());

      const results = branchInfo.map(branch => 
        `• ${branch.name} - ${branch.lastCommitDate.toLocaleString()} (${branch.lastCommitId}) by ${branch.author}\n  "${branch.message}"`
      ).join('\n\n');

      const deploymentInfo = await this.getDeploymentInfo(repo);

      return {
        content: [{ 
          type: 'text', 
          text: `Repository: ${repository}\nURL: ${repo.url}\nProject: ${repo.project}\n\nBranches (${branches.length} total, ordered by latest check-in):\n\n${results}\n\n${deploymentInfo}` 
        }]
      };
    } catch (error) {
      throw new Error('Failed to get repository info');
    }
  }

  private async getDeploymentInfo(repo: Repository): Promise<string> {
    let deploymentInfo = '';
    let foundDeployments = false;
    
    // Try Release Pipelines first
    try {
      const releaseDefsResponse = await axios.get(
        `${this.orgUrl}/${repo.project}/_apis/release/definitions?api-version=7.0`,
        {
          headers: {
            'Authorization': `Basic ${Buffer.from(`:${this.pat}`).toString('base64')}`
          }
        }
      );

      // More flexible matching for release definitions
      let relatedDefinitions = releaseDefsResponse.data.value.filter((def: any) => {
        const repoNameLower = repo.name.toLowerCase();
        const defNameLower = def.name.toLowerCase();
        

        
        // Check various matching patterns
        const nameMatch = defNameLower.includes(repoNameLower) || 
                         repoNameLower.includes(defNameLower.replace(/[^a-z0-9]/g, '')) ||
                         defNameLower.replace(/[^a-z0-9]/g, '').includes(repoNameLower.replace(/[^a-z0-9]/g, '')) ||
                         defNameLower.replace(/\s+/g, '').includes(repoNameLower) ||
                         repoNameLower.includes(defNameLower.replace(/\s+/g, ''));
        
        const artifactMatch = def.artifacts?.some((artifact: any) => {
          const alias = artifact.alias?.toLowerCase() || '';
          const repoName = artifact.definitionReference?.repository?.name?.toLowerCase() || '';
          return alias.includes(repoNameLower) || repoName.includes(repoNameLower) ||
                 repoNameLower.includes(alias) || repoNameLower.includes(repoName);
        });
        
        return nameMatch || artifactMatch;
      });
      
      // If no specific matches found, try all definitions (for broader search)
      if (relatedDefinitions.length === 0) {
        relatedDefinitions = releaseDefsResponse.data.value;
      }
      
      let latestProd = null;
      let latestQa = null;
      let allEnvironments: any[] = [];

      for (const definition of relatedDefinitions) {
        const releaseResponse = await axios.get(
          `${this.orgUrl}/${repo.project}/_apis/release/releases?definitionId=${definition.id}&$top=50&$orderBy=createdOn desc&api-version=7.0`,
          {
            headers: {
              'Authorization': `Basic ${Buffer.from(`:${this.pat}`).toString('base64')}`
            }
          }
        );
        
        for (const release of releaseResponse.data.value) {
          if (!release.environments) continue;
          
          // Collect all environments for analysis
          allEnvironments.push(...release.environments.map((env: any) => ({
            ...env,
            releaseName: release.name,
            releaseId: release.id,
            releaseDate: release.createdOn,
            definitionName: definition.name
          })));

          // Flexible environment matching
          for (const env of release.environments) {
            const envName = env.name.toLowerCase();
            
            // Production environment patterns (expanded)
            const isProd = envName.includes('prod') || 
                          envName.includes('production') || 
                          envName.includes('live') ||
                          envName.match(/\bprd\b/) ||
                          envName.includes('release') ||
                          envName === 'prod' ||
                          envName === 'production';
            
            // QA/Test environment patterns (expanded)
            const isQa = envName.includes('qa') || 
                        envName.includes('test') || 
                        envName.includes('staging') ||
                        envName.includes('uat') ||
                        envName.includes('dev') ||
                        envName.match(/\bstg\b/) ||
                        envName === 'qa' ||
                        envName === 'test';

            const deployStep = env.deploySteps?.find((step: any) => 
              ['succeeded', 'partiallysucceeded'].includes(step.status?.toLowerCase())
            ) || env.deploySteps?.[0];
            
            const deployDate = deployStep?.lastModifiedOn || env.modifiedOn || release.createdOn;
            
            // Accept any deployment status for now (not just successful)
            if (isProd && (!latestProd || new Date(deployDate) > new Date(latestProd.date))) {
              latestProd = {
                release: release.name,
                releaseId: release.id,
                date: deployDate,
                deployedBy: deployStep?.requestedBy?.displayName || release.createdBy?.displayName || 'Unknown',
                environment: env.name,
                status: env.status || 'Unknown',
                definition: definition.name
              };
            }

            if (isQa && (!latestQa || new Date(deployDate) > new Date(latestQa.date))) {
              latestQa = {
                release: release.name,
                releaseId: release.id,
                date: deployDate,
                deployedBy: deployStep?.requestedBy?.displayName || release.createdBy?.displayName || 'Unknown',
                environment: env.name,
                status: env.status || 'Unknown',
                definition: definition.name
              };
            }
          }
        }
      }

      if (latestProd || latestQa || allEnvironments.length > 0) {
        foundDeployments = true;
        deploymentInfo += '\n🚀 **Latest Deployments** (Release Pipelines):\n';
        
        if (latestProd) {
          const releaseUrl = `${this.orgUrl}/${repo.project}/_releaseProgress?_a=release-pipeline-progress&releaseId=${latestProd.releaseId}`;
          deploymentInfo += `   PROD: ${latestProd.release} (${latestProd.status}) - ${new Date(latestProd.date).toLocaleString()} by ${latestProd.deployedBy}\n`;
          deploymentInfo += `         Environment: ${latestProd.environment}\n`;
          deploymentInfo += `         Pipeline: ${latestProd.definition}\n`;
          deploymentInfo += `         Release URL: ${releaseUrl}\n`;
        } else {
          deploymentInfo += `   PROD: No production deployments found\n`;
        }

        if (latestQa) {
          const releaseUrl = `${this.orgUrl}/${repo.project}/_releaseProgress?_a=release-pipeline-progress&releaseId=${latestQa.releaseId}`;
          deploymentInfo += `   QA: ${latestQa.release} (${latestQa.status}) - ${new Date(latestQa.date).toLocaleString()} by ${latestQa.deployedBy}\n`;
          deploymentInfo += `       Environment: ${latestQa.environment}\n`;
          deploymentInfo += `       Pipeline: ${latestQa.definition}\n`;
          deploymentInfo += `       Release URL: ${releaseUrl}\n`;
        } else {
          deploymentInfo += `   QA: No QA/test deployments found\n`;
        }
        
        // Show available environments and definitions for debugging
        if (!latestProd && allEnvironments.length > 0) {
          const uniqueEnvs = [...new Set(allEnvironments.map(e => e.name))];
          deploymentInfo += `\n   📋 Available environments: ${uniqueEnvs.join(', ')}\n`;
        }
        
        // Show matched definitions for debugging
        if (relatedDefinitions.length > 0) {
          const defNames = relatedDefinitions.map((d: any) => d.name).join(', ');
          deploymentInfo += `\n   📋 Checked pipelines: ${defNames}\n`;
        }
      }

    } catch (releaseError) {
      // Fallback to Azure Pipelines
      try {
        const pipelinesResponse = await axios.get(
          `${this.orgUrl}/${repo.project}/_apis/build/definitions?api-version=7.0`,
          {
            headers: {
              'Authorization': `Basic ${Buffer.from(`:${this.pat}`).toString('base64')}`
            }
          }
        );

        // More flexible pipeline matching
        const relatedPipelines = pipelinesResponse.data.value.filter((pipeline: any) => {
          const repoNameLower = repo.name.toLowerCase();
          const pipelineNameLower = pipeline.name.toLowerCase();
          

          
          return pipelineNameLower.includes(repoNameLower) ||
                 repoNameLower.includes(pipelineNameLower.replace(/[^a-z0-9]/g, '')) ||
                 pipelineNameLower.replace(/\s+/g, '').includes(repoNameLower) ||
                 repoNameLower.includes(pipelineNameLower.replace(/\s+/g, '')) ||
                 pipeline.repository?.name?.toLowerCase().includes(repoNameLower);
        });

        let latestProd = null;
        let latestQa = null;
        let recentBuilds: any[] = [];

        for (const pipeline of relatedPipelines) {
          const runsResponse = await axios.get(
            `${this.orgUrl}/${repo.project}/_apis/build/builds?definitions=${pipeline.id}&$top=30&api-version=7.0`,
            {
              headers: {
                'Authorization': `Basic ${Buffer.from(`:${this.pat}`).toString('base64')}`
              }
            }
          );

          recentBuilds.push(...runsResponse.data.value.map((build: any) => ({
            ...build,
            pipelineName: pipeline.name
          })));

          for (const run of runsResponse.data.value) {
            // Check for deployment information
            try {
              const deploymentsResponse = await axios.get(
                `${this.orgUrl}/${repo.project}/_apis/build/builds/${run.id}/deployments?api-version=7.0`,
                {
                  headers: {
                    'Authorization': `Basic ${Buffer.from(`:${this.pat}`).toString('base64')}`
                  }
                }
              );

              for (const deployment of deploymentsResponse.data.value || []) {
                const env = deployment.deployment?.environment;
                if (!env) continue;
                
                const envName = env.name.toLowerCase();
                const deploymentDate = new Date(deployment.deployment?.lastModifiedOn || run.finishTime);
                const isSuccessful = deployment.deployment?.deploymentStatus === 'succeeded';
                
                const isProd = envName.includes('prod') || envName.includes('production') || envName.includes('live');
                const isQa = envName.includes('qa') || envName.includes('test') || envName.includes('staging');

                if (isProd && isSuccessful && (!latestProd || deploymentDate > new Date(latestProd.date))) {
                  latestProd = {
                    build: run.buildNumber,
                    date: deploymentDate.toISOString(),
                    deployedBy: run.requestedBy?.displayName || 'Unknown',
                    environment: env.name
                  };
                }

                if (isQa && isSuccessful && (!latestQa || deploymentDate > new Date(latestQa.date))) {
                  latestQa = {
                    build: run.buildNumber,
                    date: deploymentDate.toISOString(),
                    deployedBy: run.requestedBy?.displayName || 'Unknown',
                    environment: env.name
                  };
                }
              }
            } catch {
              continue;
            }
          }
        }

        if (latestProd || latestQa || recentBuilds.length > 0) {
          foundDeployments = true;
          deploymentInfo += '\n🚀 **Latest Deployments** (Azure Pipelines):\n';
          
          if (latestProd) {
            deploymentInfo += `   PROD: Build ${latestProd.build} - ${new Date(latestProd.date).toLocaleString()} by ${latestProd.deployedBy}\n`;
            deploymentInfo += `         Environment: ${latestProd.environment}\n`;
          } else {
            deploymentInfo += `   PROD: No production deployments found\n`;
          }

          if (latestQa) {
            deploymentInfo += `   QA: Build ${latestQa.build} - ${new Date(latestQa.date).toLocaleString()} by ${latestQa.deployedBy}\n`;
            deploymentInfo += `       Environment: ${latestQa.environment}\n`;
          } else {
            deploymentInfo += `   QA: No QA/test deployments found\n`;
          }
          
          // Show recent builds if no deployments found
          if (!latestProd && !latestQa && recentBuilds.length > 0) {
            const latestBuild = recentBuilds.sort((a, b) => new Date(b.finishTime || b.queueTime).getTime() - new Date(a.finishTime || a.queueTime).getTime())[0];
            deploymentInfo += `\n   📋 Latest build: ${latestBuild.buildNumber} (${latestBuild.status}) - ${new Date(latestBuild.finishTime || latestBuild.queueTime).toLocaleString()}\n`;
            deploymentInfo += `       Pipeline: ${latestBuild.pipelineName}\n`;
          }
        }

      } catch (pipelineError) {
        // Final fallback - show branch analysis
        deploymentInfo += '\n🚀 **Deployment Analysis**: \n';
        deploymentInfo += '   Unable to fetch pipeline deployment data.\n';
        deploymentInfo += '   Note: Check branch names for release patterns (release/, hotfix/, etc.)\n';
      }
    }

    if (!foundDeployments) {
      deploymentInfo += '\n🚀 **Latest Deployments**: No deployment pipelines found for this repository\n';
      deploymentInfo += '   💡 Tip: Deployments may be managed through different pipelines or manual processes\n';
    }

    return deploymentInfo;
  }

  private async getPipelineVariables(project: string, pipelineName?: string, pipelineType?: string): Promise<any> {
    try {
      let results = '';
      
      // Get build pipelines if type is build or not specified
      if (!pipelineType || pipelineType === 'build') {
        const buildDefsResponse = await axios.get(
          `${this.orgUrl}/${project}/_apis/build/definitions?api-version=7.0`,
          {
            headers: {
              'Authorization': `Basic ${Buffer.from(`:${this.pat}`).toString('base64')}`
            }
          }
        );

        const buildPipelines = pipelineName 
          ? buildDefsResponse.data.value.filter((p: any) => p.name.toLowerCase().includes(pipelineName.toLowerCase()))
          : buildDefsResponse.data.value;

        for (const pipeline of buildPipelines.slice(0, 5)) {
          const detailResponse = await axios.get(
            `${this.orgUrl}/${project}/_apis/build/definitions/${pipeline.id}?api-version=7.0`,
            {
              headers: {
                'Authorization': `Basic ${Buffer.from(`:${this.pat}`).toString('base64')}`
              }
            }
          );

          const variables = detailResponse.data.variables || {};
          results += `\n🔧 **Build Pipeline: ${pipeline.name}**\n`;
          
          if (Object.keys(variables).length === 0) {
            results += '   No variables defined\n';
          } else {
            Object.entries(variables).forEach(([key, value]: [string, any]) => {
              const isSecret = value.isSecret || false;
              const val = isSecret ? '[SECRET]' : (value.value || 'undefined');
              results += `   • ${key}: ${val}${isSecret ? ' 🔒' : ''}\n`;
            });
          }
        }
      }

      // Get release pipelines if type is release or not specified
      if (!pipelineType || pipelineType === 'release') {
        const releaseDefsResponse = await axios.get(
          `${this.orgUrl}/${project}/_apis/release/definitions?api-version=7.0`,
          {
            headers: {
              'Authorization': `Basic ${Buffer.from(`:${this.pat}`).toString('base64')}`
            }
          }
        );

        const releasePipelines = pipelineName 
          ? releaseDefsResponse.data.value.filter((p: any) => p.name.toLowerCase().includes(pipelineName.toLowerCase()))
          : releaseDefsResponse.data.value;

        for (const pipeline of releasePipelines.slice(0, 5)) {
          const detailResponse = await axios.get(
            `${this.orgUrl}/${project}/_apis/release/definitions/${pipeline.id}?api-version=7.0`,
            {
              headers: {
                'Authorization': `Basic ${Buffer.from(`:${this.pat}`).toString('base64')}`
              }
            }
          );

          const variables = detailResponse.data.variables || {};
          results += `\n🚀 **Release Pipeline: ${pipeline.name}**\n`;
          
          if (Object.keys(variables).length === 0) {
            results += '   No pipeline-level variables defined\n';
          } else {
            Object.entries(variables).forEach(([key, value]: [string, any]) => {
              const isSecret = value.isSecret || false;
              const val = isSecret ? '[SECRET]' : (value.value || 'undefined');
              results += `   • ${key}: ${val}${isSecret ? ' 🔒' : ''}\n`;
            });
          }

          // Show environment variables
          if (detailResponse.data.environments) {
            detailResponse.data.environments.forEach((env: any) => {
              if (env.variables && Object.keys(env.variables).length > 0) {
                results += `\n   📋 **Environment: ${env.name}**\n`;
                Object.entries(env.variables).forEach(([key, value]: [string, any]) => {
                  const isSecret = value.isSecret || false;
                  const val = isSecret ? '[SECRET]' : (value.value || 'undefined');
                  results += `      • ${key}: ${val}${isSecret ? ' 🔒' : ''}\n`;
                });
              }
            });
          }
        }
      }

      return {
        content: [{ type: 'text', text: results || 'No pipelines found matching the criteria' }]
      };
    } catch (error) {
      throw new Error('Failed to get pipeline variables');
    }
  }

  private async getVariableGroups(project: string, groupName?: string): Promise<any> {
    try {
      const response = await axios.get(
        `${this.orgUrl}/${project}/_apis/distributedtask/variablegroups?api-version=7.0`,
        {
          headers: {
            'Authorization': `Basic ${Buffer.from(`:${this.pat}`).toString('base64')}`
          }
        }
      );

      const variableGroups = groupName 
        ? response.data.value.filter((g: any) => g.name.toLowerCase().includes(groupName.toLowerCase()))
        : response.data.value;

      if (variableGroups.length === 0) {
        return {
          content: [{ type: 'text', text: 'No variable groups found matching the criteria' }]
        };
      }

      let results = `Found ${variableGroups.length} variable group(s):\n`;
      
      variableGroups.forEach((group: any) => {
        results += `\n📦 **${group.name}**\n`;
        results += `   Description: ${group.description || 'No description'}\n`;
        results += `   Type: ${group.type}\n`;
        
        if (group.variables && Object.keys(group.variables).length > 0) {
          results += `   Variables:\n`;
          Object.entries(group.variables).forEach(([key, value]: [string, any]) => {
            const isSecret = value.isSecret || false;
            const val = isSecret ? '[SECRET]' : (value.value || 'undefined');
            results += `      • ${key}: ${val}${isSecret ? ' 🔒' : ''}\n`;
          });
        } else {
          results += `   No variables defined\n`;
        }
      });

      return {
        content: [{ type: 'text', text: results }]
      };
    } catch (error) {
      throw new Error('Failed to get variable groups');
    }
  }

  private async findRepository(repoName: string, projectName?: string): Promise<Repository> {
    try {
      const apiUrl = projectName 
        ? `${this.orgUrl}/${projectName}/_apis/git/repositories?api-version=7.0`
        : `${this.orgUrl}/_apis/git/repositories?api-version=7.0`;

      const response = await axios.get(apiUrl, {
        headers: {
          'Authorization': `Basic ${Buffer.from(`:${this.pat}`).toString('base64')}`
        }
      });

      const repo = response.data.value.find((r: any) => 
        r.name.toLowerCase() === repoName.toLowerCase()
      );

      if (!repo) {
        throw new Error(`Repository '${repoName}' not found`);
      }

      return {
        name: repo.name,
        project: repo.project.name,
        url: repo.remoteUrl
      };
    } catch (error) {
      throw new Error(`Repository '${repoName}' not found`);
    }
  }

  private setupHandlers() {
    this.server.setRequestHandler(ListToolsRequestSchema, async () => ({
      tools: [
        {
          name: 'search_repositories',
          description: 'Search for repositories across all projects',
          inputSchema: {
            type: 'object',
            properties: {
              query: { type: 'string', description: 'Repository name or partial name to search for' }
            },
            required: ['query']
          }
        },
        {
          name: 'get_repository_info',
          description: 'Get repository URL, branches with latest check-in dates, and latest PROD/QA deployment information',
          inputSchema: {
            type: 'object',
            properties: {
              repository: { type: 'string', description: 'Repository name' },
              project: { type: 'string', description: 'Project name (optional - will search if not provided)' }
            },
            required: ['repository']
          }
        },
        {
          name: 'get_pipeline_variables',
          description: 'Get pipeline variables from build/release pipelines',
          inputSchema: {
            type: 'object',
            properties: {
              project: { type: 'string', description: 'Project name' },
              pipelineName: { type: 'string', description: 'Pipeline name (optional - will list all if not provided)' },
              pipelineType: { type: 'string', description: 'Pipeline type: build or release', enum: ['build', 'release'] }
            },
            required: ['project']
          }
        },
        {
          name: 'get_variable_groups',
          description: 'Get variable groups from a project',
          inputSchema: {
            type: 'object',
            properties: {
              project: { type: 'string', description: 'Project name' },
              groupName: { type: 'string', description: 'Variable group name (optional - will list all if not provided)' }
            },
            required: ['project']
          }
        }
      ]
    }));

    this.server.setRequestHandler(CallToolRequestSchema, async (request) => {
      const { name, arguments: args } = request.params;

      if (!args) {
        return {
          content: [{ type: 'text', text: 'Error: Missing arguments' }],
          isError: true
        };
      }

      try {
        switch (name) {
          case 'search_repositories':
            return await this.searchRepositories(args.query as string);
          case 'get_repository_info':
            return await this.getRepositoryInfo(args.repository as string, args.project as string);
          case 'get_pipeline_variables':
            return await this.getPipelineVariables(args.project as string, args.pipelineName as string, args.pipelineType as string);
          case 'get_variable_groups':
            return await this.getVariableGroups(args.project as string, args.groupName as string);
          default:
            throw new Error(`Unknown tool: ${name}`);
        }
      } catch (error: unknown) {
        const errorMessage = error instanceof Error ? error.message : 'Operation failed';
        return {
          content: [{ type: 'text', text: `Error: ${errorMessage}` }],
          isError: true
        };
      }
    });
  }

  async run() {
    const transport = new StdioServerTransport();
    await this.server.connect(transport);
  }
}

try {
  const server = new AzureDevOpsServer();
  server.run().catch((error: unknown) => {
    const errorMessage = error instanceof Error ? error.message : 'Unknown error';
    console.error('Server failed to start:', errorMessage);
    process.exit(1);
  });
} catch (error: unknown) {
  const errorMessage = error instanceof Error ? error.message : 'Unknown error';
  console.error('Failed to initialize server:', errorMessage);
  process.exit(1);
}