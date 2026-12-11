// An error whose message is safe to show to the user, plus the HTTP status to send.
// Any other error is treated as internal: logged on the server, never sent to the client.
export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
