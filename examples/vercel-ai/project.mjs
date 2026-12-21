// SDK hook. Change only the data sent back to the model, keeping the full
// tool output available to the application. Preserve all rows and their order.
export function toModelOutput({ output }) {
  return {
    type: "json",
    value: output.map(({ id, name, required, current, status, conclusion }) => ({
      id, name, required, current, status, conclusion,
    })),
  };
}
