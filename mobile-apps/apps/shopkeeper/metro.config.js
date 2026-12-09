const { getDefaultConfig } = require('expo/metro-config');
const path = require('path');

// Monorepo: let Metro see the shared @printelyx/core workspace package.
const config = getDefaultConfig(__dirname);

config.watchFolders = [path.resolve(__dirname, '../../packages/core')];
config.resolver.nodeModulesPaths = [
  path.resolve(__dirname, 'node_modules'),
  path.resolve(__dirname, '../../node_modules'),
];
config.resolver.disableHierarchicalLookup = false;

module.exports = config;
