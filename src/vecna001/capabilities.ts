/**
 * Vecna001 capability hooks — mail and notes preserved from OpenUltron.
 *
 * The OpenUltron agent reached Gmail through `ultron.connectors.gmail` and kept
 * notes in its memory store. Both capabilities are kept here as typed hooks,
 * but every hook is gated by an explicit permission grant: nothing runs, and
 * nothing touches the network or a device API, until the host app (web, APK or
 * desktop) asks the user and records the grant.
 *
 * This module is PARKED. It is not imported by the running app.
 */

import type { Vecna001Permissions, Vecna001Scope } from "./config";

/** A mail message as the host mail connector returns it. */
export interface Vecna001MailMessage {
  id: string;
  from: string;
  subject: string;
  snippet: string;
  receivedAt: number;
}

/** A note as the host notes connector returns it. */
export interface Vecna001Note {
  id: string;
  title: string;
  body: string;
  updatedAt: number;
}

/** Host-provided adapters. Leave a hook out to disable that capability. */
export interface Vecna001Host {
  mail?: {
    search(query: string, limit: number): Promise<Vecna001MailMessage[]>;
    archive?(messageId: string): Promise<boolean>;
    delete?(messageId: string): Promise<boolean>;
  };
  notes?: {
    list(limit: number): Promise<Vecna001Note[]>;
    write?(title: string, body: string): Promise<Vecna001Note>;
  };
}

export class Vecna001PermissionError extends Error {
  constructor(scope: Vecna001Scope) {
    super(
      `Vecna needs your explicit permission to use ${scope}. Nothing was read or changed.`,
    );
    this.name = "Vecna001PermissionError";
  }
}

export class Vecna001ParkedError extends Error {
  constructor() {
    super(
      "Vecna001 is parked. Mounting or calling it is disabled until the next instruction.",
    );
    this.name = "Vecna001ParkedError";
  }
}

/**
 * The permission-gated capability surface.
 *
 * `permissions` is the single source of truth: granting one scope never grants
 * another, and a revoked scope takes effect on the next call.
 */
export class Vecna001Capabilities {
  private permissions: Vecna001Permissions;
  private readonly host: Vecna001Host;

  constructor(host: Vecna001Host, permissions: Vecna001Permissions) {
    this.host = host;
    this.permissions = { ...permissions };
  }

  /** Current grants, safe to show in a settings screen. */
  grants(): Vecna001Permissions {
    return { ...this.permissions };
  }

  /** Grant one scope after the user agreed. No-op grant for an unknown scope. */
  grant(scope: Vecna001Scope): void {
    this.permissions = { ...this.permissions, [scope]: true };
  }

  /** Remove one scope. The next call that needs it fails closed. */
  revoke(scope: Vecna001Scope): void {
    this.permissions = { ...this.permissions, [scope]: false };
  }

  /** True when a scope is granted and its host adapter exists. */
  can(scope: Vecna001Scope): boolean {
    if (!this.permissions[scope]) return false;
    if (scope === "mail") return Boolean(this.host.mail);
    if (scope === "notes") return Boolean(this.host.notes);
    return true;
  }

  /** Search mail. Throws until the user grants `mail`. */
  async searchMail(
    query: string,
    limit = 10,
  ): Promise<Vecna001MailMessage[]> {
    if (!this.permissions.mail) throw new Vecna001PermissionError("mail");
    if (!this.host.mail) return [];
    return this.host.mail.search(query, Math.min(limit, 50));
  }

  /** Archive one message. Kept from OpenUltron's `email_archive` action. */
  async archiveMail(messageId: string): Promise<boolean> {
    if (!this.permissions.mail) throw new Vecna001PermissionError("mail");
    if (!this.host.mail?.archive) return false;
    return this.host.mail.archive(messageId);
  }

  /** List notes. Throws until the user grants `notes`. */
  async listNotes(limit = 20): Promise<Vecna001Note[]> {
    if (!this.permissions.notes) throw new Vecna001PermissionError("notes");
    if (!this.host.notes) return [];
    return this.host.notes.list(Math.min(limit, 100));
  }

  /** Write a note. Kept from OpenUltron's notes capability. */
  async writeNote(
    title: string,
    body: string,
  ): Promise<Vecna001Note | null> {
    if (!this.permissions.notes) throw new Vecna001PermissionError("notes");
    if (!this.host.notes?.write) return null;
    return this.host.notes.write(title, body);
  }
}
