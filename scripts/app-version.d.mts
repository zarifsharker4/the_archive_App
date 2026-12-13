/** Types for the plain-ESM version helper shared by Vite and the workflow. */
export interface AppVersion {
  versionCode: number;
  versionName: string;
  commit: string;
}

export interface AppVersionManifest extends AppVersion {
  buildTime: string;
  apkUrl: string;
  releaseUrl: string;
}

export const RELEASE_OWNER: string;
export const RELEASE_REPO: string;
export const RELEASE_TAG: string;
export const APK_ASSET: string;
export const APK_URL: string;
export const RELEASE_URL: string;

export function appVersion(): AppVersion;
export function appVersionManifest(buildTime?: string): AppVersionManifest;
export function stampGradleVersion(filePath?: string): {
  versionCode: number;
  versionName: string;
};
