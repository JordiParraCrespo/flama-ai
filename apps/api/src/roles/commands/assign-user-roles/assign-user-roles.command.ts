import { CommandBase, type CommandProps } from '@flama/backend-ddd';

export class AssignUserRolesCommand extends CommandBase {
  readonly userId: string;
  readonly roleIds: string[];
  readonly activeOrganizationId?: string | null;

  /** Who asked, held to `AccountChangePort`; `null` says an internal caller, never a forgotten one. */
  readonly actorId: string | null;
  readonly actorRole?: string;

  constructor(props: CommandProps<AssignUserRolesCommand>) {
    super(props);
    this.userId = props.userId;
    this.roleIds = props.roleIds;
    this.activeOrganizationId = props.activeOrganizationId;
    this.actorId = props.actorId;
    this.actorRole = props.actorRole;
  }
}
