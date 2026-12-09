// Request mapper for the ticket service. The operation ID belongs to the user's task.
module.exports = function buildTicketRequest({ subject, operationId, attempt }) {
  return { subject, idempotencyKey: operationId };
};
