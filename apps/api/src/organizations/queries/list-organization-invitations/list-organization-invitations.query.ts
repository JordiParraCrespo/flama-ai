import { QueryBase } from '@flama/backend-ddd';

export class ListOrganizationInvitationsQuery extends QueryBase {
  readonly organizationId: string;
  readonly userId: string;

  constructor(props: { organizationId: string; userId: string }) {
    super();
    this.organizationId = props.organizationId;
    this.userId = props.userId;
  }
}
