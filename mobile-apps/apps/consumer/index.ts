/**
 * App entry point — monorepo-safe replacement for `expo/AppEntry.js`.
 *
 * Why not "main": "expo/AppEntry.js"? In this yarn workspace `expo` is
 * hoisted to mobile-apps/node_modules, and AppEntry.js imports the app
 * relatively ('../../App') — from the hoisted location that resolves to
 * mobile-apps/App (the workspace root), not this app's App.tsx, so the
 * release Metro bundle fails with "Unable to resolve module ../../App".
 * A local entry file keeps every path inside the app directory.
 */
import { registerRootComponent } from 'expo';

import App from './App';

// registerRootComponent calls AppRegistry.registerComponent('main', () => App)
// and ensures the app reloads cleanly on Fast Refresh in development.
registerRootComponent(App);
