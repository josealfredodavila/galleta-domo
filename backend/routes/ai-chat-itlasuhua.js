/* ================================================================
   routes/ai-chat-itlasuhua.js — REY ITLASUHUA (v3.0)
   ================================================================
   POST /api/ai/chat-itlasuhua
   La lógica vive en services/chat-engine.js + personajes/itlasuhua.js.
================================================================ */

'use strict';

const express = require('express');
const router = express.Router();

const { autenticarSesion, crearHandler } = require('../services/chat-engine');
const itlasuhua = require('../services/personajes/itlasuhua');

router.post('/', autenticarSesion, crearHandler(itlasuhua));

module.exports = router;