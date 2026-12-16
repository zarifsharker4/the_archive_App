/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as accountAuth from "../accountAuth.js";
import type * as accountHash from "../accountHash.js";
import type * as accountVecna from "../accountVecna.js";
import type * as aiApiHandler from "../aiApiHandler.js";
import type * as aiDiagnostics from "../aiDiagnostics.js";
import type * as aiHandlerConfig from "../aiHandlerConfig.js";
import type * as aiKeyDetect from "../aiKeyDetect.js";
import type * as aiKeys from "../aiKeys.js";
import type * as aiPool from "../aiPool.js";
import type * as aiPoolHealth from "../aiPoolHealth.js";
import type * as aiProviders from "../aiProviders.js";
import type * as aiStudio from "../aiStudio.js";
import type * as aiTransport from "../aiTransport.js";
import type * as aiUserKeys from "../aiUserKeys.js";
import type * as apiHandler from "../apiHandler.js";
import type * as appSettings from "../appSettings.js";
import type * as archiveGateway from "../archiveGateway.js";
import type * as attachments from "../attachments.js";
import type * as auth from "../auth.js";
import type * as auth_accountPinAuth from "../auth/accountPinAuth.js";
import type * as auth_cleanError from "../auth/cleanError.js";
import type * as auth_dailyPinAuth from "../auth/dailyPinAuth.js";
import type * as auth_firebaseAuth from "../auth/firebaseAuth.js";
import type * as auth_masterHandoff from "../auth/masterHandoff.js";
import type * as auth_tempMasterAuth from "../auth/tempMasterAuth.js";
import type * as authTag from "../authTag.js";
import type * as books from "../books.js";
import type * as branding from "../branding.js";
import type * as calls from "../calls.js";
import type * as cerebroImages from "../cerebroImages.js";
import type * as cerebroTemplates from "../cerebroTemplates.js";
import type * as chat from "../chat.js";
import type * as community from "../community.js";
import type * as crons from "../crons.js";
import type * as devices from "../devices.js";
import type * as discordBridge from "../discordBridge.js";
import type * as downloads from "../downloads.js";
import type * as dungeonMasterPin from "../dungeonMasterPin.js";
import type * as emailOtpAuth from "../emailOtpAuth.js";
import type * as emailOtpSend from "../emailOtpSend.js";
import type * as emailOtpTemplate from "../emailOtpTemplate.js";
import type * as emailPinAuth from "../emailPinAuth.js";
import type * as emailService from "../emailService.js";
import type * as emailTheme from "../emailTheme.js";
import type * as entitlements from "../entitlements.js";
import type * as files from "../files.js";
import type * as firebaseVerify from "../firebaseVerify.js";
import type * as forums from "../forums.js";
import type * as game404 from "../game404.js";
import type * as gateManifesto from "../gateManifesto.js";
import type * as gateMusic from "../gateMusic.js";
import type * as geminiPoolSeed from "../geminiPoolSeed.js";
import type * as ghost from "../ghost.js";
import type * as grammarFixer from "../grammarFixer.js";
import type * as guestCleanup from "../guestCleanup.js";
import type * as guestDrops from "../guestDrops.js";
import type * as harringtonAgents from "../harringtonAgents.js";
import type * as hellfire from "../hellfire.js";
import type * as http from "../http.js";
import type * as inboxSettings from "../inboxSettings.js";
import type * as keyProbe from "../keyProbe.js";
import type * as lighthouse from "../lighthouse.js";
import type * as loginPin from "../loginPin.js";
import type * as magicLink from "../magicLink.js";
import type * as magicLinkTemplate from "../magicLinkTemplate.js";
import type * as masterAdmin from "../masterAdmin.js";
import type * as masterApiKey from "../masterApiKey.js";
import type * as masterProvision from "../masterProvision.js";
import type * as masterPurge from "../masterPurge.js";
import type * as messages from "../messages.js";
import type * as monetization from "../monetization.js";
import type * as music from "../music.js";
import type * as notebook from "../notebook.js";
import type * as notes from "../notes.js";
import type * as openrouterPoolSeed from "../openrouterPoolSeed.js";
import type * as posts from "../posts.js";
import type * as proRecovery from "../proRecovery.js";
import type * as profile from "../profile.js";
import type * as push from "../push.js";
import type * as pushNode from "../pushNode.js";
import type * as rateLimit from "../rateLimit.js";
import type * as referrals from "../referrals.js";
import type * as social from "../social.js";
import type * as tagPins from "../tagPins.js";
import type * as themeOverrides from "../themeOverrides.js";
import type * as users from "../users.js";
import type * as util from "../util.js";
import type * as vault from "../vault.js";
import type * as vecna from "../vecna.js";
import type * as vecna001 from "../vecna001.js";
import type * as vecnaBrainKeys from "../vecnaBrainKeys.js";
import type * as vecnaConsole from "../vecnaConsole.js";
import type * as vecnaLink from "../vecnaLink.js";
import type * as vecnaWeb from "../vecnaWeb.js";
import type * as voiceControls from "../voiceControls.js";
import type * as voiceNotes from "../voiceNotes.js";
import type * as voiceSeed from "../voiceSeed.js";
import type * as zGuide from "../zGuide.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  accountAuth: typeof accountAuth;
  accountHash: typeof accountHash;
  accountVecna: typeof accountVecna;
  aiApiHandler: typeof aiApiHandler;
  aiDiagnostics: typeof aiDiagnostics;
  aiHandlerConfig: typeof aiHandlerConfig;
  aiKeyDetect: typeof aiKeyDetect;
  aiKeys: typeof aiKeys;
  aiPool: typeof aiPool;
  aiPoolHealth: typeof aiPoolHealth;
  aiProviders: typeof aiProviders;
  aiStudio: typeof aiStudio;
  aiTransport: typeof aiTransport;
  aiUserKeys: typeof aiUserKeys;
  apiHandler: typeof apiHandler;
  appSettings: typeof appSettings;
  archiveGateway: typeof archiveGateway;
  attachments: typeof attachments;
  auth: typeof auth;
  "auth/accountPinAuth": typeof auth_accountPinAuth;
  "auth/cleanError": typeof auth_cleanError;
  "auth/dailyPinAuth": typeof auth_dailyPinAuth;
  "auth/firebaseAuth": typeof auth_firebaseAuth;
  "auth/masterHandoff": typeof auth_masterHandoff;
  "auth/tempMasterAuth": typeof auth_tempMasterAuth;
  authTag: typeof authTag;
  books: typeof books;
  branding: typeof branding;
  calls: typeof calls;
  cerebroImages: typeof cerebroImages;
  cerebroTemplates: typeof cerebroTemplates;
  chat: typeof chat;
  community: typeof community;
  crons: typeof crons;
  devices: typeof devices;
  discordBridge: typeof discordBridge;
  downloads: typeof downloads;
  dungeonMasterPin: typeof dungeonMasterPin;
  emailOtpAuth: typeof emailOtpAuth;
  emailOtpSend: typeof emailOtpSend;
  emailOtpTemplate: typeof emailOtpTemplate;
  emailPinAuth: typeof emailPinAuth;
  emailService: typeof emailService;
  emailTheme: typeof emailTheme;
  entitlements: typeof entitlements;
  files: typeof files;
  firebaseVerify: typeof firebaseVerify;
  forums: typeof forums;
  game404: typeof game404;
  gateManifesto: typeof gateManifesto;
  gateMusic: typeof gateMusic;
  geminiPoolSeed: typeof geminiPoolSeed;
  ghost: typeof ghost;
  grammarFixer: typeof grammarFixer;
  guestCleanup: typeof guestCleanup;
  guestDrops: typeof guestDrops;
  harringtonAgents: typeof harringtonAgents;
  hellfire: typeof hellfire;
  http: typeof http;
  inboxSettings: typeof inboxSettings;
  keyProbe: typeof keyProbe;
  lighthouse: typeof lighthouse;
  loginPin: typeof loginPin;
  magicLink: typeof magicLink;
  magicLinkTemplate: typeof magicLinkTemplate;
  masterAdmin: typeof masterAdmin;
  masterApiKey: typeof masterApiKey;
  masterProvision: typeof masterProvision;
  masterPurge: typeof masterPurge;
  messages: typeof messages;
  monetization: typeof monetization;
  music: typeof music;
  notebook: typeof notebook;
  notes: typeof notes;
  openrouterPoolSeed: typeof openrouterPoolSeed;
  posts: typeof posts;
  proRecovery: typeof proRecovery;
  profile: typeof profile;
  push: typeof push;
  pushNode: typeof pushNode;
  rateLimit: typeof rateLimit;
  referrals: typeof referrals;
  social: typeof social;
  tagPins: typeof tagPins;
  themeOverrides: typeof themeOverrides;
  users: typeof users;
  util: typeof util;
  vault: typeof vault;
  vecna: typeof vecna;
  vecna001: typeof vecna001;
  vecnaBrainKeys: typeof vecnaBrainKeys;
  vecnaConsole: typeof vecnaConsole;
  vecnaLink: typeof vecnaLink;
  vecnaWeb: typeof vecnaWeb;
  voiceControls: typeof voiceControls;
  voiceNotes: typeof voiceNotes;
  voiceSeed: typeof voiceSeed;
  zGuide: typeof zGuide;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {};
