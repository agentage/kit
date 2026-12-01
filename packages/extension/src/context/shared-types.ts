// Empty on purpose: `agentage-extension types` writes src/agentage-env.d.ts, which adds the keys.
export interface Settings {}

// Qualified setting keys (<owner>.<key>, shared.<key>) to their value type.
export interface SettingMap {}

// Qualified secret names (<owner>.<name>, shared.<name>) to string.
export interface SecretMap {}

// Database names to 'own', 'read' or 'write'; a used one is <owner>.<name>.
export interface Databases {}
