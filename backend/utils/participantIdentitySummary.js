// Never infer a person's identity from a shared name or school in a read request.
function summarizeParticipantIdentities(rows) {
  const numbers = new Set();
  let unlinkedRegistrationTotal = 0;
  for (const row of rows) {
    if (row.isVirtualTeam) continue;
    const number = String(row.athleteNumber || '').trim();
    if (number) numbers.add(number);
    else unlinkedRegistrationTotal++;
  }
  return { uniqueParticipantTotal: numbers.size, unlinkedRegistrationTotal };
}
module.exports = { summarizeParticipantIdentities };
