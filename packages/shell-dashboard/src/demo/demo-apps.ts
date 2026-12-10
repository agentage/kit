import type { ComponentType } from 'react';
import { FactoryApp } from './factory-app.js';
import { LogsApp } from './logs-app.js';
import { MemoryApp } from './memory-app.js';
import { AccountApp, CloudApp, MarketApp } from './simple-apps.js';

export const DEMO_APPS: Record<string, ComponentType> = {
  memory: MemoryApp,
  logs: LogsApp,
  factory: FactoryApp,
  market: MarketApp,
  cloud: CloudApp,
  account: AccountApp,
};
