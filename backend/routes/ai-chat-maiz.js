/* ================================================================
   routes/ai-chat-maiz.js — CAPITÁN MAÍZ (v3.0)
   ================================================================
   POST /api/ai/chat-maiz  y  /api/ai/chat-maiz/chat-maiz
   La lógica vive en services/chat-engine.js + personajes/maiz.js.
================================================================ */

'use strict';

const express = require('express');
const router = express.Router();

const { autenticarSesion, crearHandler } = require('../services/chat-engine');
const maiz = require('../services/personajes/maiz');

router.post(['/', '/chat-maiz'], autenticarSesion, crearHandler(maiz));

module.exports = router;