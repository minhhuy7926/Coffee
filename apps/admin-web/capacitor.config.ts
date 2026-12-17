import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.gianghuy.brewpos.admin',
  appName: 'BrewPOS Admin',
  webDir: 'dist',
  ios: {
    loggingBehavior: 'none',
    contentInset: 'never',
    preferredContentMode: 'mobile',
  },
};

export default config;
