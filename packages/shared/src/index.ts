export interface AppMetadata {
  readonly productName: string;
  readonly applicationName: string;
  readonly version: string;
  readonly buildStage: string;
  readonly productionTarget: string;
  readonly identifier: string;
}

export const APP_METADATA: AppMetadata = {
  productName: 'BrewPOS',
  applicationName: 'BrewPOS Terminal',
  version: '0.1.0',
  buildStage: 'Development Build',
  productionTarget: 'Windows 10/11 x64',
  identifier: 'com.brewpos.terminal',
} as const;
