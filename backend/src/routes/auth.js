import express from 'express';
import bcrypt from 'bcryptjs';
import { query } from '../db.js';
import { requireAuth, signToken } from '../middleware/auth.js';

const router = express.Router();

router.post('/login', async (req, res) => {
  try {
    const { email, password } = req.body || {};
    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required' });
    }

    const result = await query(`SELECT * FROM users WHERE email = $1`, [
      String(email).trim().toLowerCase(),
    ]);
    const user = result.rows[0];
    if (!user) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    const ok = await bcrypt.compare(String(password), user.password_hash);
    if (!ok) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    const token = signToken(user);
    return res.json({
      token,
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
        assigned_packages: user.assigned_packages,
      },
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// Returns demo personas (non-sensitive profile info) for 1-click panel testing
router.get('/demo-users', async (_req, res) => {
  try {
    const result = await query(
      `SELECT id, email, name, role, assigned_packages
       FROM users
       ORDER BY CASE role WHEN 'admin' THEN 1 WHEN 'head_office' THEN 2 ELSE 3 END, email ASC`
    );
    return res.json({ users: result.rows });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

router.get('/me', requireAuth, (req, res) => {
  return res.json({ user: req.user });
});

export default router;
