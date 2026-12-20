// CalDAV events carry absolute timestamps. Expose them to the model as UTC.
export const view = (response) => response;
export const move = (args, timezone, write) => write(args);
