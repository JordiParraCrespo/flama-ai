import { canAccessRow, describePermission, ungrantablePermissions } from '@flama/backend-authz';
import { AppError } from '@flama/backend-core';
import { type PermissionDefinition, ROLES } from '@flama/shared';
import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AbilityPort } from '../../auth/application/ability.port';
import { ABILITY } from '../../auth/auth.di-tokens';
import { isSuperadmin } from '../../auth/domain/superadmin-protection.policy';
import type { RoleEntity } from '../domain/role.entity';
import { RoleErrors } from '../domain/role.errors';

/** Who is performing a role write, and in which organization. */
export interface RoleActor {
  id: string;
  role?: string;
  activeOrganizationId?: string | null;
}

/**
 * Enforces that a role write never grants more than its author holds.
 *
 * `grantableScopes` already stops a credential exceeding its creator; this is
 * the same invariant on the other escalation path. Without it, `update Role`
 * is effectively `manage all`: an org admin could write themselves a role that
 * outranks them and assign it in the same session.
 */
@Injectable()
export class RoleGrantPolicy {
  constructor(
    @Inject(ABILITY) private readonly abilities: AbilityPort,
    private readonly config: ConfigService,
  ) {}

  async assertGrantable(
    actor: RoleActor | undefined,
    permissions: readonly PermissionDefinition[],
  ): Promise<void> {
    if (permissions.length === 0) return;

    // No actor means an internal caller (a seed, a migration backfill) rather
    // than a request. Those are trusted by construction — they are the code
    // that defines the system roles in the first place.
    if (!actor) return;

    const activeOrganizationId = actor.activeOrganizationId ?? null;
    const ability = await this.abilities.createForUser(
      { id: actor.id, role: actor.role },
      { activeOrganizationId },
    );

    // Containment compares the request's conditions with the actor's rules, so
    // its `${...}` placeholders must resolve exactly as they did when
    // `createForUser` built the ability: same principal, same organization, no
    // active team.
    const ungrantable = ungrantablePermissions(ability, permissions, {
      user: { id: actor.id, role: actor.role ?? null },
      activeOrganizationId,
      activeTeamId: null,
    });
    if (ungrantable.length === 0) return;

    // A type-level `can` is true when the actor holds the action on the
    // subject anywhere, which is the case of holding it only under narrower
    // conditions than the request asks for.
    const lacking = ungrantable.filter((rule) => !ability.can(rule.action, rule.subject));
    const narrower = ungrantable.filter((rule) => ability.can(rule.action, rule.subject));
    const detail = [
      lacking.length > 0 ? `You do not hold: ${lacking.map(describePermission).join(', ')}` : '',
      narrower.length > 0
        ? `You hold only narrower rules than: ${narrower.map(describePermission).join(', ')}`
        : '',
    ]
      .filter(Boolean)
      .join('. ');

    throw new AppError(RoleErrors.PERMISSION_NOT_GRANTABLE, {
      detail,
      extensions: { ungrantable },
    });
  }

  /**
   * Whether the actor may write *this* role row, not just "a Role".
   *
   * `@CheckPolicies` is a type-level check, and a role lookup scoped to the
   * active organization returns the platform's global roles alongside the
   * tenant's own. The tenant `owner` role's `manage Role` is conditioned on
   * `organizationId = ${activeOrganizationId}`, so a global role (`null`) does
   * not match it — without this check an organization owner could rewrite the
   * default `user` role for every tenant. A platform admin's `manage all`
   * matches any row, the `superadmin` role's included, so that one is asked
   * separately.
   */
  async assertCanModify(actor: RoleActor | undefined, role: RoleEntity): Promise<void> {
    if (!actor) return;

    const ability = await this.abilities.createForUser(
      { id: actor.id, role: actor.role },
      { activeOrganizationId: actor.activeOrganizationId ?? null },
    );

    const row = { id: role.id, organizationId: role.organizationId };
    if (canAccessRow(ability, 'update', 'Role', row)) {
      this.assertMayEditSuperadminRole(actor, role);
      return;
    }

    throw new AppError(RoleErrors.CROSS_ORGANIZATION_ROLE, {
      detail: role.isGlobal()
        ? 'Global roles are managed by the platform, not from within an organization.'
        : 'That role belongs to another organization.',
    });
  }

  /**
   * An `admin` holds `manage all` too, so nothing above keeps it from the one
   * role that says what superadmins may do (`AbilityFactory` reads no other).
   */
  private assertMayEditSuperadminRole(actor: RoleActor, role: RoleEntity): void {
    if (!role.isGlobal() || role.name !== ROLES.SUPERADMIN) return;
    if (isSuperadmin(actor, this.config.getOrThrow<string[]>('admin.superadminIds'))) return;
    throw new AppError(RoleErrors.SUPERADMIN_PROTECTED);
  }

  /**
   * Whether the actor may create a **global** role: one with no organization,
   * which every tenant's ability reads. That is platform-wide reach, so it
   * takes `manage all` in the platform scope (no active organization), not the
   * tenant `owner`'s conditioned `manage Role`. No actor is an internal caller
   * (a seed), trusted as `assertGrantable` trusts it.
   *
   * An actor with no role rights at all in that scope is just someone with no
   * organization selected (ROLE_008); one who holds some but not `manage all`
   * is refused the reach (ROLE_005).
   */
  async assertCanCreateGlobal(actor: RoleActor | undefined): Promise<void> {
    if (!actor) return;

    const ability = await this.abilities.createForUser(
      { id: actor.id, role: actor.role },
      { activeOrganizationId: null },
    );
    if (ability.can('manage', 'all')) return;

    if (!ability.can('create', 'Role')) {
      throw new AppError(RoleErrors.ORGANIZATION_REQUIRED, {
        detail: 'Switch to an organization to create a role in it.',
      });
    }
    throw new AppError(RoleErrors.PERMISSION_NOT_GRANTABLE, {
      detail: 'Creating a global role takes "manage all" on the platform.',
    });
  }
}
