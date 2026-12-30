// Shared orchestrator error types used across services to avoid circular imports.

export class InstanceAlreadyExistsError extends Error {
  constructor() {
    super("instance_already_exists");
    this.name = "InstanceAlreadyExistsError";
  }
}
