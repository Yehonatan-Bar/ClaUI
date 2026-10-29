/* eslint-disable @typescript-eslint/no-var-requires */
const path = require('path');

/** @type {import('webpack').Configuration[]} */
module.exports = [
  // Extension host (Node.js context)
  {
    name: 'extension',
    target: 'node',
    mode: 'none',
    entry: './src/extension/extension.ts',
    output: {
      path: path.resolve(__dirname, 'dist'),
      filename: 'extension.js',
      libraryTarget: 'commonjs2',
    },
    externals: {
      vscode: 'commonjs vscode',
    },
    resolve: {
      extensions: ['.ts', '.js'],
    },
    module: {
      rules: [
        {
          test: /\.ts$/,
          exclude: /node_modules/,
          use: 'ts-loader',
        },
      ],
    },
    devtool: 'nosources-source-map',
  },
  // Webview (browser context)
  {
    name: 'webview',
    target: 'web',
    mode: 'none',
    entry: './src/webview/index.tsx',
    output: {
      path: path.resolve(__dirname, 'dist'),
      filename: 'webview.js',
    },
    resolve: {
      extensions: ['.ts', '.tsx', '.js', '.jsx'],
    },
    module: {
      rules: [
        {
          test: /\.tsx?$/,
          exclude: /node_modules/,
          use: 'ts-loader',
        },
        {
          test: /\.css$/,
          use: ['style-loader', 'css-loader'],
        },
        {
          // Small UI images are inlined as data: URIs (allowed by the webview CSP img-src).
          test: /\.png$/,
          type: 'asset/inline',
        },
      ],
    },
    devtool: 'nosources-source-map',
  },
  // Bridge Providers runtime (Node.js CLI, runs outside VS Code) — spawned
  // instead of the claude CLI for Grok / Antigravity / OpenAI-compatible tabs.
  {
    name: 'bridge-runtime',
    target: 'node',
    mode: 'none',
    entry: {
      'cli': './src/bridge-runtime/cli.ts',
      'mcp/command-server': './src/bridge-runtime/mcp/commandMcpServer.ts',
    },
    output: {
      path: path.resolve(__dirname, 'dist', 'bridge-runtime'),
      filename: '[name].js',
      libraryTarget: 'commonjs2',
    },
    resolve: {
      extensions: ['.ts', '.js'],
    },
    module: {
      rules: [
        {
          test: /\.ts$/,
          exclude: /node_modules/,
          use: 'ts-loader',
        },
      ],
    },
    optimization: {
      minimize: false,
    },
    devtool: 'nosources-source-map',
  },
  // Remote Control runtime (Node.js, runs outside VS Code): the stdio MCP server
  // and CLI that external tools launch. The extension copies these into
  // ~/.claui/remote-control/bin/<version>/ behind stable launchers.
  {
    name: 'remote-control-runtime',
    target: 'node',
    mode: 'none',
    entry: {
      'mcp-server': './src/remote-control-runtime/mcpServerMain.ts',
      'cli': './src/remote-control-runtime/cli.ts',
      'client': './src/remote-control-runtime/client.ts',
    },
    output: {
      path: path.resolve(__dirname, 'dist', 'remote-control-runtime'),
      filename: '[name].js',
      libraryTarget: 'commonjs2',
    },
    resolve: {
      extensions: ['.ts', '.js'],
    },
    module: {
      rules: [
        {
          test: /\.ts$/,
          exclude: /node_modules/,
          use: 'ts-loader',
        },
      ],
    },
    optimization: {
      minimize: false,
    },
    devtool: false,
  },
  // Particle Accelerator runtime (Node.js CLI, runs outside VS Code)
  {
    name: 'particle-accelerator-runtime',
    target: 'node',
    mode: 'none',
    entry: {
      'cli': './src/particle-accelerator-runtime/cli.ts',
      'hooks/claude-pre-tool-use': './src/particle-accelerator-runtime/hooks/claudePreToolUse.ts',
      'hooks/codex-pre-tool-use': './src/particle-accelerator-runtime/hooks/codexPreToolUse.ts',
    },
    output: {
      path: path.resolve(__dirname, 'dist', 'particle-accelerator-runtime'),
      filename: '[name].js',
      libraryTarget: 'commonjs2',
    },
    externals: {
      vscode: 'commonjs vscode',
    },
    resolve: {
      extensions: ['.ts', '.js'],
    },
    module: {
      rules: [
        {
          test: /\.ts$/,
          exclude: /node_modules/,
          use: 'ts-loader',
        },
      ],
    },
    optimization: {
      minimize: false,
    },
    devtool: 'nosources-source-map',
  },
  // Super Particle Accelerator runtime (Node.js hooks, runs outside VS Code)
  {
    name: 'super-particle-accelerator-runtime',
    target: 'node',
    mode: 'none',
    entry: {
      'hooks/claude-spa': './src/super-particle-accelerator-runtime/hooks/claudeSuperParticleAccelerator.ts',
      'hooks/codex-spa': './src/super-particle-accelerator-runtime/hooks/codexSuperParticleAccelerator.ts',
    },
    output: {
      path: path.resolve(__dirname, 'dist', 'super-particle-accelerator-runtime'),
      filename: '[name].js',
      libraryTarget: 'commonjs2',
    },
    externals: {
      vscode: 'commonjs vscode',
    },
    resolve: {
      extensions: ['.ts', '.js'],
    },
    module: {
      rules: [
        {
          test: /\.ts$/,
          exclude: /node_modules/,
          use: 'ts-loader',
        },
      ],
    },
    optimization: {
      minimize: false,
    },
    devtool: 'nosources-source-map',
  },
  // Workspace Access Guard runtime (Node.js hooks, runs outside VS Code)
  {
    name: 'workspace-access-guard-runtime',
    target: 'node',
    mode: 'none',
    entry: {
      'hooks/claude-wag': './src/workspace-access-guard-runtime/hooks/claudeWorkspaceAccessGuard.ts',
      'hooks/codex-wag': './src/workspace-access-guard-runtime/hooks/codexWorkspaceAccessGuard.ts',
    },
    output: {
      path: path.resolve(__dirname, 'dist', 'workspace-access-guard-runtime'),
      filename: '[name].js',
      libraryTarget: 'commonjs2',
    },
    externals: {
      vscode: 'commonjs vscode',
    },
    resolve: {
      extensions: ['.ts', '.js'],
    },
    module: {
      rules: [
        {
          test: /\.ts$/,
          exclude: /node_modules/,
          use: 'ts-loader',
        },
      ],
    },
    optimization: {
      minimize: false,
    },
    devtool: 'nosources-source-map',
  },
];
