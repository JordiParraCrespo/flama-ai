import { CommandBase, type CommandProps } from '@flama/backend-ddd';

export class UpdateUserCommand extends CommandBase {
  readonly userId: string;
  /** Who asked, held to `AccountChangePort`; `null` says an internal caller, never a forgotten one. */
  readonly actorId: string | null;
  readonly firstName?: string;
  readonly lastName?: string;
  readonly isActive?: boolean;

  constructor(props: CommandProps<UpdateUserCommand>) {
    super(props);
    this.userId = props.userId;
    this.actorId = props.actorId;
    this.firstName = props.firstName;
    this.lastName = props.lastName;
    this.isActive = props.isActive;
  }
}
