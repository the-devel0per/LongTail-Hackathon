function getNewYorkClock(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(date);

  const map = {};
  for (const p of parts) {
    map[p.type] = p.value;
  }

  const weekday = map.weekday || 'Mon';
  const hour = Number(map.hour || 0);
  const minute = Number(map.minute || 0);
  const etTimeLabel = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')} ET`;
  return { weekday, minutes: hour * 60 + minute, etTimeLabel };
}

export function getUsEquityMarketSession(date = new Date()) {
  const { weekday, minutes, etTimeLabel } = getNewYorkClock(date);
  if (weekday === 'Sat' || weekday === 'Sun') {
    return {
      status: 'Closed',
      sessionCode: 'closed',
      isActiveSession: false,
      etTimeLabel,
      label: 'US Eq: Closed (Weekend)',
    };
  }
  if (minutes >= 570 && minutes < 960) {
    return {
      status: 'Regular Trading',
      sessionCode: 'regular',
      isActiveSession: true,
      etTimeLabel,
      label: 'US Eq: Open',
    };
  }
  if (minutes >= 240 && minutes < 570) {
    return {
      status: 'Pre-Market',
      sessionCode: 'pre_market',
      isActiveSession: true,
      etTimeLabel,
      label: 'US Eq: Pre-Market',
    };
  }
  if (minutes >= 960 && minutes < 1200) {
    return {
      status: 'After-Hours',
      sessionCode: 'after_hours',
      isActiveSession: true,
      etTimeLabel,
      label: 'US Eq: After-Hours',
    };
  }
  return {
    status: 'Closed',
    sessionCode: 'closed',
    isActiveSession: false,
    etTimeLabel,
    label: 'US Eq: Closed',
  };
}

export function getAssetMarketSession(assetClass, date = new Date()) {
  if (assetClass === 'tokenized_equity') {
    const eq = getUsEquityMarketSession(date);
    return {
      tokenVenueStatus: 'On-chain 24/7',
      underlyingMarketStatus: eq.status,
      label: eq.label,
    };
  }

  return {
    tokenVenueStatus: '24/7 Spot',
    underlyingMarketStatus: '24/7 Global',
    label: '24/7 Spot',
  };
}
