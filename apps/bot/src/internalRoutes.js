const express = require("express");
const { INTERNAL_KEY_HEADER, isInternalKey } = require("@sparcky/database");
const { closeTicketFromPanel } = require("./utils/ticketCloser");
const logger = require("./utils/logger");
const { t } = require("./utils/t");

/** Routes appelées par l'API du panel, sur le réseau Docker uniquement. */
function registerInternalRoutes(app, client) {
  app.post("/internal/tickets/close", express.json(), async (req, res) => {
    if (!isInternalKey(req.headers[INTERNAL_KEY_HEADER])) return res.sendStatus(401);

    const { guildId, channelId, closedBy } = req.body || {};
    try {
      const error = await closeTicketFromPanel(client, { guildId, channelId, closedBy });
      if (error) return res.status(409).json({ error: await t({ guildId }, error) });
      return res.json({ success: true });
    } catch (err) {
      logger.error(`[INTERNAL] Fermeture du ticket ${channelId} impossible: ${err?.message}`);
      return res.sendStatus(500);
    }
  });
}

module.exports = { registerInternalRoutes };
