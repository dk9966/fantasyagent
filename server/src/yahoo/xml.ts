function escapeXml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

export function rosterPutXml(
  date: string,
  moves: { playerKey: string; position: string }[],
): string {
  const players = moves
    .map(
      (move) => `      <player>
        <player_key>${escapeXml(move.playerKey)}</player_key>
        <position>${escapeXml(move.position)}</position>
      </player>`,
    )
    .join("\n");
  return `<?xml version="1.0"?>
<fantasy_content>
  <roster>
    <coverage_type>date</coverage_type>
    <date>${escapeXml(date)}</date>
    <players>
${players}
    </players>
  </roster>
</fantasy_content>`;
}

export function addDropXml(opts: {
  teamKey: string;
  addPlayerKey: string;
  dropPlayerKey: string;
  faabBid?: number;
}): string {
  const bid =
    opts.faabBid != null
      ? `\n    <faab_bid>${opts.faabBid}</faab_bid>`
      : "";
  return `<?xml version="1.0"?>
<fantasy_content>
  <transaction>
    <type>add/drop</type>${bid}
    <players>
      <player>
        <player_key>${escapeXml(opts.addPlayerKey)}</player_key>
        <transaction_data>
          <type>add</type>
          <destination_team_key>${escapeXml(opts.teamKey)}</destination_team_key>
        </transaction_data>
      </player>
      <player>
        <player_key>${escapeXml(opts.dropPlayerKey)}</player_key>
        <transaction_data>
          <type>drop</type>
          <source_team_key>${escapeXml(opts.teamKey)}</source_team_key>
        </transaction_data>
      </player>
    </players>
  </transaction>
</fantasy_content>`;
}

export function tradeXml(opts: {
  traderTeamKey: string;
  tradeeTeamKey: string;
  note: string;
  send: string[];
  receive: string[];
}): string {
  const sendPlayers = opts.send.map(
    (playerKey) => `      <player>
        <player_key>${escapeXml(playerKey)}</player_key>
        <transaction_data>
          <type>pending_trade</type>
          <source_team_key>${escapeXml(opts.traderTeamKey)}</source_team_key>
          <destination_team_key>${escapeXml(opts.tradeeTeamKey)}</destination_team_key>
        </transaction_data>
      </player>`,
  );
  const receivePlayers = opts.receive.map(
    (playerKey) => `      <player>
        <player_key>${escapeXml(playerKey)}</player_key>
        <transaction_data>
          <type>pending_trade</type>
          <source_team_key>${escapeXml(opts.tradeeTeamKey)}</source_team_key>
          <destination_team_key>${escapeXml(opts.traderTeamKey)}</destination_team_key>
        </transaction_data>
      </player>`,
  );
  return `<?xml version="1.0"?>
<fantasy_content>
  <transaction>
    <type>pending_trade</type>
    <trader_team_key>${escapeXml(opts.traderTeamKey)}</trader_team_key>
    <tradee_team_key>${escapeXml(opts.tradeeTeamKey)}</tradee_team_key>
    <trade_note>${escapeXml(opts.note)}</trade_note>
    <players>
${[...sendPlayers, ...receivePlayers].join("\n")}
    </players>
  </transaction>
</fantasy_content>`;
}
