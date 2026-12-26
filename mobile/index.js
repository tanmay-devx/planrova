import { registerRootComponent } from 'expo';

import App from './App';

// registerRootComponent calls AppRegistry.registerComponent('main', () => App);
// Note: AlarmActivity is now 100% pure native Android Kotlin (no JS runtime required).
registerRootComponent(App);
