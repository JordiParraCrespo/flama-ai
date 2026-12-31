import { CommandBase, type CommandProps } from '@flama/backend-ddd';

export class DeleteUserCommand extends CommandBase {
  readonly userId: string;
  /** Who asked, held to `AccountChangePort`; absent for an internal caller. */
  readonly actorId?: string;

  constructor(props: CommandProps<DeleteUserCommand>) {
    super(props);
    this.userId = props.userId;
    this.actorId = props.actorId;
  }
}
