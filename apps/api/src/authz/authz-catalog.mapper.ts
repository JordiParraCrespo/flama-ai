import { canGrant, type ResourceDefinition, type ResourceRegistry } from '@flama/backend-authz';
import type { AbilityContext, AppAbility } from '@flama/shared';
import type {
  AuthzCatalogResponseDto,
  AuthzResourceDto,
  AuthzRuleDto,
} from './dtos/authz-catalog.response.dto';

/**
 * Registry declarations → the catalog wire shape.
 *
 * Pure and DI-free: the query handler resolves the ability and delegates the
 * shaping here.
 */
export function toResourceDto(resource: ResourceDefinition): AuthzResourceDto {
  return {
    subject: resource.subject,
    label: resource.label,
    group: resource.group,
    actions: resource.actions.map((action) => ({
      name: action.name,
      ...(action.label ? { label: action.label } : {}),
      ...(action.sensitive !== undefined ? { sensitive: action.sensitive } : {}),
    })),
    ...(resource.fields ? { fields: [...resource.fields] } : {}),
    scopes: [...resource.scopes],
    ...(resource.credentialScope ? { credentialScope: resource.credentialScope } : {}),
  };
}

export function toCatalogResponse(
  registry: ResourceRegistry,
  ability: AppAbility,
  context: AbilityContext,
): AuthzCatalogResponseDto {
  const groups = registry.byGroup().map((group) => ({
    group: group.group,
    resources: group.resources.map(toResourceDto),
  }));

  // The same containment rule the write path enforces, evaluated up front so
  // the role builder can disable what would be rejected rather than surfacing
  // the rejection after the fact. Known rules are unconditioned and
  // containment respects conditions, so what an actor holds only under one (a
  // tenant owner's `manage Member`) is left out: they may grant it with their
  // own organization condition, which this list cannot express.
  const grantable: AuthzRuleDto[] = registry
    .knownRules()
    .filter((rule) => canGrant(ability, [rule], context))
    .map((rule) => ({ action: rule.action, subject: rule.subject }));

  return { groups, grantable };
}
