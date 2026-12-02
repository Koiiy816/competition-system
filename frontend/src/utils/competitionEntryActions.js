export const getCompetitionEntryActions = (user, view, status) => {
  const roles = user?.roles || [];
  const isAdmin = roles.includes('admin');
  const canScore = roles.some(role => ['admin', 'chief_referee', 'referee'].includes(role));
  const isScoringView = canScore && view === 'scoring';
  return {
    canScore,
    isScoringView,
    showDetails: !isScoringView,
    showRegistration: !isScoringView && !isAdmin && roles.includes('organization') && status === 'registration'
  };
};
