import { Router } from 'express';
import * as govSiteController from '../controllers/govSite.controller';
import { validate } from '../middlewares/validate.middleware';
import { createGovSiteSchema, updateGovSiteSchema, pollSiteSchema, verifyDeptIdSchema, suggestDeptIdQuerySchema, govSiteParamsSchema } from '../validators/govSite.validator';
import { requireSuperAdmin } from '../middlewares/requireRole';
import { requirePollAccess } from '../middlewares/requirePermission';
import { asyncHandler } from '../utils/asyncHandler';
import { pollLimiter } from '../middlewares/rateLimit.middleware';

// Fully public: the website lists the government sites (the search filters,
// and a site's works page opened from a work's agency name) without logging
// in. Mutating and polling actions stay admin-gated below.
export const govSiteRouter = Router();
govSiteRouter.get('/', asyncHandler(govSiteController.list));
govSiteRouter.get('/:id', validate(govSiteParamsSchema, 'params'), asyncHandler(govSiteController.getById));

// Mounted under /admin (requireAuth + requireAdmin applied there) --
// FR-N1.9: every Admin can view the site list; triggering a poll needs the Poll
// or Poll-and-Tag Admin role; only Super Admin may add/edit a site (source
// configuration).
export const adminGovSiteRouter = Router();
adminGovSiteRouter.get('/', asyncHandler(govSiteController.listAdmin));
adminGovSiteRouter.post('/', requireSuperAdmin, validate(createGovSiteSchema), asyncHandler(govSiteController.create));
adminGovSiteRouter.patch('/:id', requireSuperAdmin, validate(govSiteParamsSchema, 'params'), validate(updateGovSiteSchema), asyncHandler(govSiteController.update));

// Autocomplete for the deptId field of the Add Site form -- Super Admin only,
// like the form it serves.
adminGovSiteRouter.get('/dept-id-suggestions', requireSuperAdmin, validate(suggestDeptIdQuerySchema, 'query'), asyncHandler(govSiteController.suggestDeptId));

// Live deptId probe for the Add Site form -- Super Admin only, same as
// create/edit (this is part of source configuration, not polling control).
adminGovSiteRouter.post('/verify-dept-id', requireSuperAdmin, validate(verifyDeptIdSchema), asyncHandler(govSiteController.verifyDeptId));

adminGovSiteRouter.post('/poll-all', requirePollAccess, pollLimiter, asyncHandler(govSiteController.pollAll));
adminGovSiteRouter.post('/:id/poll', requirePollAccess, pollLimiter, validate(govSiteParamsSchema, 'params'), validate(pollSiteSchema), asyncHandler(govSiteController.pollOne));
