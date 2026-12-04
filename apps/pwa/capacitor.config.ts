import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.gkd.guike',
  appName: '归刻',
  webDir: 'dist',
  // MainActivity applies system bar, display cutout and keyboard insets to the WebView container.
  plugins: { SystemBars: { insetsHandling: 'disable', style: 'LIGHT' } },
};

export default config;
