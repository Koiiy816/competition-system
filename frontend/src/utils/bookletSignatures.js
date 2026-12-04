import { createRequestKey } from './requestKey.js';

export const BOOKLET_SIGNATURES_KEY = 'results_booklet_signature_groups_v1';
export const newSignatureSlot = () => ({ id: createRequestKey(), name: '', image: '' });
export const newSignatureGroup = (label = '') => ({ id: createRequestKey(), label, slots: [newSignatureSlot()] });

export const loadBookletSignatures = () => {
  try {
    const saved = JSON.parse(localStorage.getItem(BOOKLET_SIGNATURES_KEY) || 'null');
    if (Array.isArray(saved) && saved.every(group => typeof group?.id === 'string'
      && typeof group.label === 'string' && Array.isArray(group.slots)
      && group.slots.every(slot => typeof slot?.id === 'string' && typeof slot.image === 'string'
        && (slot.name === undefined || typeof slot.name === 'string')))) {
      // Existing browser settings had only an image.  Normalize them once so
      // old signatures continue to work while names become available.
      return saved.map(group => ({
        ...group,
        slots: group.slots.map(slot => ({ ...slot, name: typeof slot.name === 'string' ? slot.name : '' }))
      }));
    }
  } catch {
    // Read the previous fixed signature fields when no valid custom format exists.
  }
  return [
    ['裁判长', 'chief_signatures', 'chief_signature'],
    ['副裁判长', 'deputy_chief_signatures'],
    ['编排长', 'organizer_signatures', 'organizer_signature']
  ].map(([label, key, legacyKey]) => {
    let images = [];
    try {
      const saved = JSON.parse(localStorage.getItem(key) || 'null');
      if (Array.isArray(saved)) images = saved.filter(image => typeof image === 'string');
    } catch { /* Fall back to the old single signature. */ }
    if (!images.length && legacyKey) {
      try { images = [localStorage.getItem(legacyKey) || '']; } catch { /* Start blank. */ }
    }
    return { ...newSignatureGroup(label), slots: (images.length ? images : ['']).map(image => ({ ...newSignatureSlot(), image })) };
  });
};
