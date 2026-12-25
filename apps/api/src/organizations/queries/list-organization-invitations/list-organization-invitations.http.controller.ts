import { ApiAuthProblemResponses } from '@flama/backend-core';
import { Controller, Get, Param, ParseUUIDPipe, UseGuards, Version } from '@nestjs/common';
import { QueryBus } from '@nestjs/cqrs';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { CheckPolicies } from '../../../auth/decorators/check-policies.decorator';
import { CurrentUser } from '../../../auth/decorators/current-user.decorator';
import { OrganizationScoped } from '../../../auth/decorators/organization-scoped.decorator';
import { RequireScopes } from '../../../auth/decorators/require-scopes.decorator';
import { ApiAuthGuard } from '../../../auth/guards/api-auth.guard';
import { PoliciesGuard } from '../../../auth/guards/policies.guard';
import { OrganizationInvitationProblemResponses } from '../../decorators/invitation-problem-responses.decorator';
import { InvitationResponseDto } from '../../dtos/organization.response.dto';
import { ListOrganizationInvitationsQuery } from './list-organization-invitations.query';

@ApiTags('Organization invitations')
@ApiBearerAuth()
@ApiAuthProblemResponses()
@OrganizationInvitationProblemResponses()
@UseGuards(ApiAuthGuard, PoliciesGuard)
@Controller('organizations')
export class ListOrganizationInvitationsHttpController {
  constructor(private readonly queryBus: QueryBus) {}

  @Get(':orgId/invitations')
  @Version('1')
  @RequireScopes('invitations:read')
  @OrganizationScoped('orgId')
  @CheckPolicies({ action: 'read', subject: 'Invitation' })
  @ApiOperation({ summary: 'List pending invitations for an organization' })
  @ApiResponse({ status: 200, type: [InvitationResponseDto] })
  list(
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @CurrentUser('id') userId: string,
  ): Promise<InvitationResponseDto[]> {
    return this.queryBus.execute<ListOrganizationInvitationsQuery, InvitationResponseDto[]>(
      new ListOrganizationInvitationsQuery({ organizationId: orgId, userId }),
    );
  }
}
