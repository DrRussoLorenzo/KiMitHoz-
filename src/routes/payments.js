const express = require('express');
const Stripe = require('stripe');
const mongoose = require('mongoose');
const auth = require('../middleware/auth');
const { Party, TicketOrder } = require('../models');

const router = express.Router();
let stripeClient;

function stripe() {
  if (!process.env.STRIPE_SECRET_KEY) {
    const error = new Error('A jegyvásárlás jelenleg nincs beállítva.');
    error.status = 503;
    throw error;
  }
  if (!stripeClient) stripeClient = new Stripe(process.env.STRIPE_SECRET_KEY);
  return stripeClient;
}

function releaseReservation(order) {
  return Party.updateOne(
    { _id: order.party, ticketReservations: order._id, reservedTickets: { $gt: 0 } },
    { $pull: { ticketReservations: order._id }, $inc: { reservedTickets: -1 } }
  );
}

async function finishOrder(order, status) {
  await releaseReservation(order);
  await TicketOrder.updateOne(
    { _id: order._id, status: 'pending' },
    { $set: { status } }
  );
}

async function fulfillPaidSession(session) {
  const orderId = session.metadata?.orderId;
  if (!mongoose.isValidObjectId(orderId)) return;
  const order = await TicketOrder.findById(orderId);
  if (!order || order.stripeSessionId !== session.id || order.status === 'paid') return;
  if (
    session.payment_status !== 'paid' ||
    session.currency !== 'huf' ||
    session.amount_total !== order.amountHuf
  )
    return;

  const partyId = order.party;
  const userId = order.user;
  const orderObjectId = order._id;
  const result = await Party.updateOne(
    { _id: partyId, ticketReservations: orderObjectId },
    [
      {
        $set: {
          members: {
            $let: {
              vars: {
                memberIds: {
                  $map: { input: { $ifNull: ['$members', []] }, as: 'member', in: '$$member.user' },
                },
              },
              in: {
                $cond: [
                  { $in: [userId, '$$memberIds'] },
                  {
                    $map: {
                      input: { $ifNull: ['$members', []] },
                      as: 'member',
                      in: {
                        $cond: [
                          { $eq: ['$$member.user', userId] },
                          { $mergeObjects: ['$$member', { status: 'going' }] },
                          '$$member',
                        ],
                      },
                    },
                  },
                  { $concatArrays: [{ $ifNull: ['$members', []] }, [{ user: userId, status: 'going' }]] },
                ],
              },
            },
          },
          ticketReservations: {
            $filter: {
              input: { $ifNull: ['$ticketReservations', []] },
              as: 'reservation',
              cond: { $ne: ['$$reservation', orderObjectId] },
            },
          },
          reservedTickets: { $max: [0, { $subtract: [{ $ifNull: ['$reservedTickets', 0] }, 1] }] },
        },
      },
    ]
  );

  if (!result.matchedCount) {
    const alreadyGoing = await Party.exists({
      _id: partyId,
      members: { $elemMatch: { user: userId, status: 'going' } },
    });
    if (!alreadyGoing) {
      await stripe().refunds.create(
        { payment_intent: session.payment_intent },
        { idempotencyKey: `ticket-refund-${order._id}` }
      );
      await TicketOrder.updateOne({ _id: order._id }, { $set: { status: 'refunded' } });
      return;
    }
  }
  await TicketOrder.updateOne({ _id: order._id }, { $set: { status: 'paid', paidAt: new Date() } });
}

async function handleWebhook(req, res) {
  if (!process.env.STRIPE_WEBHOOK_SECRET)
    return res.status(503).json({ message: 'A fizetési értesítések nincsenek beállítva.' });
  let event;
  try {
    event = stripe().webhooks.constructEvent(
      req.body,
      req.headers['stripe-signature'],
      process.env.STRIPE_WEBHOOK_SECRET
    );
  } catch (_error) {
    return res.status(400).json({ message: 'Érvénytelen Stripe-aláírás.' });
  }

  try {
    const session = event.data.object;
    if (['checkout.session.completed', 'checkout.session.async_payment_succeeded'].includes(event.type)) {
      await fulfillPaidSession(session);
    } else if (
      ['checkout.session.expired', 'checkout.session.async_payment_failed'].includes(event.type)
    ) {
      const order = await TicketOrder.findOne({ stripeSessionId: session.id, status: 'pending' });
      if (order) await finishOrder(order, event.type.endsWith('expired') ? 'expired' : 'failed');
    }
    return res.json({ received: true });
  } catch (error) {
    console.error('Stripe webhook processing failed:', error);
    return res.status(500).json({ message: 'A fizetési értesítés feldolgozása sikertelen.' });
  }
}

router.use(auth);

router.post('/parties/:partyId/checkout', async (req, res, next) => {
  let order;
  let reserved = false;
  try {
    if (!process.env.STRIPE_SECRET_KEY)
      return res.status(503).json({ message: 'A jegyvásárlás jelenleg nincs beállítva.' });
    const provider = stripe();
    const party = await Party.findById(req.params.partyId);
    if (!party || party.visibility !== 'public' || party.isArchived)
      return res.status(404).json({ message: 'A nyilvános buli nem található.' });
    if (party.ticketPrice <= 0)
      return res.status(400).json({ message: 'Ehhez a bulihoz ingyenes csatlakozás tartozik.' });
    if (!Number.isSafeInteger(party.ticketPrice) || party.ticketPrice > 99999999)
      return res.status(400).json({ message: 'A belépő ára érvénytelen.' });
    if (new Date(party.date) <= new Date())
      return res.status(400).json({ message: 'Erre a már elkezdődött bulira nem vásárolható jegy.' });
    if (!Number.isInteger(req.user.age) || req.user.age < (party.minAge || 16))
      return res.status(403).json({ message: `Ehhez a bulihoz legalább ${party.minAge || 16} évesnek kell lenned.` });
    if (party.host.equals(req.user._id))
      return res.status(400).json({ message: 'A buli szervezőjének nem kell jegyet vásárolnia.' });
    if (party.members.some((member) => member.user.equals(req.user._id) && member.status === 'going'))
      return res.status(409).json({ message: 'Már van jegyed ehhez a bulihoz.' });

    order = await TicketOrder.findOne({ party: party._id, user: req.user._id });
    if (order?.status === 'paid')
      return res.status(409).json({ message: 'Már van jegyed ehhez a bulihoz.' });
    if (order?.status === 'pending' && order.stripeSessionId) {
      const existingSession = await provider.checkout.sessions.retrieve(order.stripeSessionId);
      if (existingSession.status === 'open' && existingSession.url)
        return res.json({ checkoutUrl: existingSession.url, orderId: order._id });
      if (existingSession.status === 'complete' && existingSession.payment_status === 'paid') {
        await fulfillPaidSession(existingSession);
        return res.status(409).json({ message: 'A fizetésed már beérkezett.' });
      }
      await finishOrder(order, 'expired');
    } else if (order?.status === 'pending') {
      return res.status(409).json({ message: 'A jegyvásárlás feldolgozás alatt van, próbáld újra.' });
    }

    if (!order) {
      order = await TicketOrder.create({
        party: party._id,
        user: req.user._id,
        amountHuf: party.ticketPrice,
        status: 'pending',
      });
    } else {
      order.status = 'pending';
      order.amountHuf = party.ticketPrice;
      order.stripeSessionId = undefined;
      order.paidAt = undefined;
      await order.save();
    }

    const reservedParty = await Party.findOneAndUpdate(
      {
        _id: party._id,
        visibility: 'public',
        isArchived: { $ne: true },
        ticketPrice: party.ticketPrice,
        $expr: {
          $lt: [
            {
              $add: [
                {
                  $size: {
                    $filter: {
                      input: { $ifNull: ['$members', []] },
                      as: 'member',
                      cond: { $eq: ['$$member.status', 'going'] },
                    },
                  },
                },
                { $ifNull: ['$reservedTickets', 0] },
              ],
            },
            '$maxGuests',
          ],
        },
      },
      { $addToSet: { ticketReservations: order._id }, $inc: { reservedTickets: 1 } },
      { new: true }
    );
    if (!reservedParty) {
      await TicketOrder.updateOne({ _id: order._id }, { $set: { status: 'expired' } });
      return res.status(409).json({ message: 'A buli betelt, vagy már nem vásárolható rá jegy.' });
    }
    reserved = true;

    const origin = (process.env.CLIENT_ORIGIN || 'http://127.0.0.1:3000').replace(/\/$/, '');
    const session = await provider.checkout.sessions.create(
      {
        mode: 'payment',
        payment_method_types: ['card'],
        expires_at: Math.ceil(Date.now() / 1000) + 30 * 60,
        line_items: [
          {
            quantity: 1,
            price_data: {
              currency: 'huf',
              unit_amount: party.ticketPrice,
              product_data: {
                name: `Belépő: ${party.title}`,
                description: `${party.location} · ${new Date(party.date).toLocaleString('hu-HU')}`,
              },
            },
          },
        ],
        metadata: {
          orderId: order._id.toString(),
          partyId: party._id.toString(),
          userId: req.user._id.toString(),
        },
        success_url: `${origin}/?ticket_payment=success&order_id=${order._id}`,
        cancel_url: `${origin}/?ticket_payment=cancel&party_id=${party._id}`,
      },
      { idempotencyKey: `ticket-checkout-${order._id}-${Date.now()}` }
    );
    order.stripeSessionId = session.id;
    await order.save();
    return res.json({ checkoutUrl: session.url, orderId: order._id });
  } catch (error) {
    if (reserved && order) {
      await releaseReservation(order).catch(() => {});
      await TicketOrder.updateOne({ _id: order._id, status: 'pending' }, { $set: { status: 'failed' } }).catch(() => {});
    }
    if (error?.code === 11000)
      return res.status(409).json({ message: 'Már van folyamatban lévő jegyvásárlásod ehhez a bulihoz.' });
    next(error);
  }
});

router.get('/orders/:orderId', async (req, res, next) => {
  try {
    const order = await TicketOrder.findOne({ _id: req.params.orderId, user: req.user._id });
    if (!order) return res.status(404).json({ message: 'A jegyvásárlás nem található.' });
    if (order.status === 'pending' && order.stripeSessionId) {
      const session = await stripe().checkout.sessions.retrieve(order.stripeSessionId);
      if (session.status === 'complete' && session.payment_status === 'paid') await fulfillPaidSession(session);
      else if (session.status === 'expired') await finishOrder(order, 'expired');
    }
    const latest = await TicketOrder.findById(order._id).select('status amountHuf party paidAt');
    res.json({ order: latest });
  } catch (error) {
    next(error);
  }
});

module.exports = { router, handleWebhook };
