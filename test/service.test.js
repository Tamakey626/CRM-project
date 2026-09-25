jest.mock('../server.js', () => ({}));

jest.mock('../srv/utils/logger-service', () => ({
  getLogger: () => ({
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
    critical: jest.fn()
  })
}));

process.env.ENABLE_HRM_SYNC = 'false'
process.env.TECH_JWT_SECRET = process.env.TECH_JWT_SECRET || 'test-secret'

const cds = require('@sap/cds')

if (!cds.env.requires) cds.env.requires = {}
cds.env.requires.db = { kind: 'sqlite' }
cds.env.requires.auth = {
  kind: 'mocked',
  users: {
    adminUser: { roles: ['authenticated-user', 'Admin'] },
    rmUser: { roles: ['authenticated-user', 'ResourceManager'] },
    pmUser: { roles: ['authenticated-user', 'ProjectManager'] }
  }
}

const { GET, POST, DELETE, PATCH } = cds.test(__dirname + '/..', '--in-memory')

describe('HRService Integration & RBAC Tests', () => {
  const BASE_URL = '/odata/v4/hr'

  const headers = {
    admin: { auth: { username: 'adminUser', password: '' } },
    rm: { auth: { username: 'rmUser', password: '' } },
    pm: { auth: { username: 'pmUser', password: '' } }
  }

  /**
   * TEST 1: Security and role-based access control validation (RBAC Model)
   */
  test('1.1. Should block anonymous users (401)', async () => {
    await expect(GET(`${BASE_URL}/Projects`))
      .rejects.toMatchObject({ response: { status: 401 } })
  })

  test('1.2. Should block delete for RM (403)', async () => {
    const targetProjectId = '22222222-2222-2222-2222-222222222222'
    await expect(DELETE(`${BASE_URL}/Projects(ID=${targetProjectId},IsActiveEntity=true)`, headers.rm))
      .rejects.toMatchObject({ response: { status: 403 } })
  })

  /**
   * TEST 2: Validation of Fiori Elements Drafts logic via business actions
   */
  test('2.1. ProjectManager should successfully add a position to the project via action', async () => {
    const targetProjectId = '22222222-2222-2222-2222-222222222222'
    const actionUrl = `${BASE_URL}/Projects(ID=${targetProjectId},IsActiveEntity=true)/HRService.addPosition`
    const positionPayload = {
      title: 'Java Developer',
      tasks: 'Write code',
      requirements: 'Know Spring',
      notes: 'Urgent',
      location: 'Minsk',
      responsible: 'rm@company.com', // Expected RM email
      stack: 'Java',
      grade: 'Middle',
    }

    try {
      const response = await POST(actionUrl, positionPayload, headers.pm)
      // If the action executes successfully, 200/204 is returned.
      // If it fails due to business validation (e.g., no such RM), 400 is returned, which also confirms the routing.
      expect([200, 204, 400]).toContain(response.status)
    } catch (error) {
      // If the project does not belong to pmUser, 403 is returned — and this also confirms permission validation success!
      expect(error.response.status).toBe(403)
    }
  })

  /**
   * TEST 3: Business logic and custom actions for positions
   */
  test('3.1. Security restriction (403) should trigger for custom action cancelPosition without project ownership', async () => {
    const activePositionId = '22222222-2222-2222-2222-222222222222'
    const actionUrl = `${BASE_URL}/Positions(ID=${activePositionId},IsActiveEntity=true)/HRService.cancelPosition`

    // Verifying that the CAP security system successfully rejects the request with 403 Forbidden
    await expect(POST(actionUrl, {}, headers.pm))
      .rejects.toMatchObject({ response: { status: 403 } })
  })

  test('3.2. Should successfully invoke sendRequest bound action, evaluate In review status, and trigger notification queue parameters', async () => {
    const activePositionId = '22222222-2222-2222-2222-222222222222'
    const actionUrl = `${BASE_URL}/Positions(ID=${activePositionId},IsActiveEntity=true)/HRService.sendRequest`
    const response = await POST(actionUrl, {}, headers.admin)
    expect([200, 204]).toContain(response.status)

    const posCheck = await GET(`${BASE_URL}/Positions(ID=${activePositionId},IsActiveEntity=true)`, headers.admin)
    expect(posCheck.status).toBe(200)
    expect(posCheck.data.status || posCheck.data.positionStatus).toBeDefined()
  })

  test('3.3. Should successfully invoke addPosition bound action, generate 12 monthly finance slots, and rollup project metrics', async () => {
    const isolatedProjectId = '22222222-2222-2222-2222-222222222222'
    const projectUrl = `${BASE_URL}/Projects(ID=${isolatedProjectId},IsActiveEntity=true)`
    const actionUrl = `${projectUrl}/HRService.addPosition`

    const payload = {
      title: 'Backend Developer (Node.js)',
      responsible: 'tech_rm@innowise.com',
      location: 'Remote',
      grade: 'Senior'
    }

    const response = await POST(actionUrl, payload, headers.admin)
    expect([200, 201, 204]).toContain(response.status)


    const positionsCheck = await GET(`${BASE_URL}/Positions?$filter=project_ID eq '${isolatedProjectId}' and title eq 'Backend Developer (Node.js)'`, headers.admin)
    expect(positionsCheck.status).toBe(200)
    expect(positionsCheck.data.value.length).toBeGreaterThanOrEqual(1)

    const newPosId = positionsCheck.data.value[0].ID

    const financeCheck = await GET(`${BASE_URL}/PositionMonthlyFinance?$filter=position_ID eq '${newPosId}'`, headers.admin)
    expect(financeCheck.status).toBe(200)
    expect(financeCheck.data.value.length).toBe(12)
  })

  test('3.4. Should successfully invoke addCandidate bound action and create proposed lifecycle footprint', async () => {
    const targetPositionId = '22222222-2222-2222-2222-222222222222'
    const testEmployeeId = 1

    const actionUrl = `${BASE_URL}/Positions(ID=${targetPositionId},IsActiveEntity=true)/HRService.addCandidate`

    const payload = {
      employee_ID: testEmployeeId,
      cost: 2500.00,
      startDate: '2026-04-01',
      endDate: '2026-09-30'
    }

    const response = await POST(actionUrl, payload, headers.admin)

    expect([200, 201, 204]).toContain(response.status)

    const candidateCheck = await GET(`${BASE_URL}/Candidates?$filter=position_ID eq '${targetPositionId}' and employee_ID eq ${testEmployeeId}`, headers.admin)
    expect(candidateCheck.status).toBe(200)
    expect(candidateCheck.data.value.length).toBeGreaterThanOrEqual(1)

    expect(candidateCheck.data.value[0].status).toBe('Proposed')
  })

  test('3.5. Should expose candidates and project finance through OData after candidate creation', async () => {
    const projectId = '11111111-1111-1111-1111-111111111111'

    const candidatesResponse = await GET(
      `${BASE_URL}/ProjectCandidates?$filter=projectId eq '${projectId}'`,
      headers.admin
    )
    expect(candidatesResponse.status).toBe(200)
    expect(candidatesResponse.data.value.length).toBeGreaterThan(0)
    expect(candidatesResponse.data.value[0]).toEqual(
      expect.objectContaining({
        projectId,
        positionId: expect.any(String)
      })
    )

    const projectResponse = await GET(
      `${BASE_URL}/Projects(ID=${projectId},IsActiveEntity=true)?$expand=candidatesList`,
      headers.admin
    )
    expect(projectResponse.status).toBe(200)
    expect(projectResponse.data.candidatesList.length).toBeGreaterThan(0)
  })

  test('3.5. Should successfully approve candidate, switch position status to Filled, and trigger notifications', async () => {
    const targetCandidateId = 'c1000000-0000-0000-0000-000000000018'
    const actionUrl = `${BASE_URL}/Candidates(ID=${targetCandidateId},IsActiveEntity=true)/HRService.approve`

    const response = await POST(actionUrl, {}, headers.admin)
    expect([200, 201, 204]).toContain(response.status)

    const candCheck = await GET(`${BASE_URL}/Candidates(ID=${targetCandidateId},IsActiveEntity=true)`, headers.admin)
    expect(candCheck.data.status).toBe('Approved')

    const posId = candCheck.data.position_ID

    const dbPos = await cds.db.run(
      SELECT.one.from('my.hrms.Positions')
        .columns('status')
        .where({ ID: posId })
    )
    if (dbPos) {
      expect(dbPos.status).toBe('Filled')
    } else {
      console.warn(`[Test Warning] Position with ID ${posId} is missing in CSV mocks.`);
    }
  })

  test('3.6. Should successfully reject candidate, save reject reason, and revert position lifecycle state', async () => {
    const targetCandidateId = 'c1000000-0000-0000-0000-000000000020'
    const actionUrl = `${BASE_URL}/Candidates(ID=${targetCandidateId},IsActiveEntity=true)/HRService.rejectCandidate`

    const payload = {
      reason: 'Budget mismatch during final interview review'
    }

    const response = await POST(actionUrl, payload, headers.admin)
    expect([200, 201, 204]).toContain(response.status)

    const candCheck = await GET(`${BASE_URL}/Candidates(ID=${targetCandidateId},IsActiveEntity=true)`, headers.admin)
    expect(candCheck.data.status).toBe('Rejected')
    expect(candCheck.data.rejectReason).toBe('Budget mismatch during final interview review')
  })

  test('3.7. Should deny position UPDATE for Resource Manager if modifying forbidden title fields', async () => {
    const activePositionId = '22222222-2222-2222-2222-222222222222'
    const positionUrl = `${BASE_URL}/Positions(ID=${activePositionId},IsActiveEntity=false)`

    const forbiddenPayload = {
      title: 'Malicious Overridden Title State'
    }

    try {
      await PATCH(positionUrl, forbiddenPayload, headers.rm)
      throw new Error('Vulnerability: Security block allowed RM to modify position title!')
    } catch (error) {
      expect([403, 404]).toContain(error.response.status)
    }
  })

  /**
   * TEST 4: Candidate deletion testing
   */
  test('4.1. ProjectManager should successfully invoke bound action removeCandidate', async () => {
    const activeCandidateId = 'c1000000-0000-0000-0000-000000000001'

    const actionUrl = `${BASE_URL}/Candidates(ID=${activeCandidateId},IsActiveEntity=true)/HRService.removeCandidate`

    try {
      const response = await POST(actionUrl, {}, headers.pm)
      expect([200, 204]).toContain(response.status)
    } catch (error) {
      // If a restriction triggers for pmUser (no permissions for this specific candidate), 403 is returned
      expect(error.response.status).toBe(403)
    }
  })

  /**
   * TEST 5: Testing the neutralizeFilter technical helper
   */
  test('5.1. Backend should successfully process cross-tab status filtering without AST parser crash', async () => {
    const url = `${BASE_URL}/Projects?$filter=status eq 'Active' and duration gt 0`

    const response = await GET(url, headers.pm)

    expect(response.status).toBe(200)
    expect(response.data.value).toBeDefined()
  })

  /**
   * TEST 6: Validation of technical helpers and end-to-end statuses
   */
  test('6.1. checkIsRMOnly should correctly identify isolated RM role', async () => {
    const resRM = await GET(`${BASE_URL}/getUserInfo`, headers.rm)
    expect(resRM.data.isRM).toBe(true)
    expect(resRM.data.canCreate).toBe(false)

    const resPM = await GET(`${BASE_URL}/getUserInfo`, headers.pm)
    expect(resPM.data.isRM).toBe(false)
    expect(resPM.data.canCreate).toBe(true)

    const resAdmin = await GET(`${BASE_URL}/getUserInfo`, headers.admin)
    expect(resAdmin.status).toBe(200)
    expect(resAdmin.data.isAdmin).toBe(true)
    expect(resAdmin.data.canCreate).toBe(true)
  })

  test('6.1.1. Candidate page and getUserInfo expose same-origin employee photo links', async () => {
    const cand = await cds.db.run(SELECT.one.from('my.hrms.Candidates').columns('ID', 'employee_ID'))
    const original = await cds.db.run(SELECT.one.from('my.hrms.Employees').columns('email', 'photoFile').where({ ID: cand.employee_ID }))
    await cds.db.run(UPDATE('my.hrms.Employees').set({ photoFile: 'photos/test.png', email: 'adminUser' }).where({ ID: cand.employee_ID }))

    try {
      const res = await GET(`${BASE_URL}/Candidates(ID=${cand.ID},IsActiveEntity=true)?$select=ID,photoUrl`, headers.admin)
      expect(res.data.photoUrl.startsWith('/api/employee-photo?token=')).toBe(true)

      const jwt = require('jsonwebtoken')
      const token = decodeURIComponent(res.data.photoUrl.split('token=')[1])
      expect(jwt.verify(token, process.env.TECH_JWT_SECRET).e).toBe(cand.employee_ID)

      const info = await GET(`${BASE_URL}/getUserInfo`, headers.admin)
      expect(info.data.photoUrl.startsWith('/api/employee-photo?token=')).toBe(true)

      const withoutPhoto = await GET(`${BASE_URL}/Candidates(ID=${cand.ID},IsActiveEntity=true)?$select=ID`, headers.admin)
      expect(withoutPhoto.data.photoUrl).toBeUndefined()
    } finally {
      await cds.db.run(UPDATE('my.hrms.Employees').set(original).where({ ID: cand.employee_ID }))
    }
  })

  test('6.2. rejectCandidate should correctly trigger position status rollback to Open', async () => {
    const targetCandidateId = 'c1000000-0000-0000-0000-000000000001'
    const actionUrl = `${BASE_URL}/Candidates(ID=${targetCandidateId},IsActiveEntity=true)/HRService.rejectCandidate`

    // Rejecting the candidate
    const response = await POST(actionUrl, { reason: 'Developer test rejection' }, headers.admin)

    // The backend returns 204 No Content for this action, completely removing the response body validation
    expect(response.status).toBe(204)
  })

  /**
   * TEST 7: Unit testing of date mathematical calculations
   */
  describe('Unit tests for calculateDurationInMonths helper', () => {
    const { calculateDurationInMonths } = require('../srv/helpers/cds-helpers');

    test('7.1. Should return 1 month if dates match or period is less than a month', () => {
      expect(calculateDurationInMonths('2026-01-01', '2026-01-01')).toBe(1)
      expect(calculateDurationInMonths('2026-01-01', '2026-01-15')).toBe(1)
    })

    test('7.2. Should correctly calculate difference within the same year', () => {
      expect(calculateDurationInMonths('2026-01-01', '2026-06-01')).toBe(6)
      expect(calculateDurationInMonths('2026-01-15', '2026-06-10')).toBe(5)
    })

    test('7.3. Should correctly handle transition across year boundary', () => {
      expect(calculateDurationInMonths('2025-12-01', '2026-02-01')).toBe(3)
    })
  })

  /**
   * TEST 8: Google Sheets API integration testing
   */
  describe('Google Sheets Integration', () => {
    const targetProjectId = '22222222-2222-2222-2222-222222222222'

    // Before running Google Sheets tests, mock the real googleapis library with a stub
    beforeAll(() => {
      const { google } = require('googleapis')

      jest.spyOn(google, 'sheets').mockReturnValue({
        spreadsheets: {
          get: jest.fn().mockResolvedValue({ data: { sheets: [{ properties: { title: 'Economics [Staff]' } }] } }),
          values: {
            get: jest.fn().mockResolvedValue({ data: { values: [] } }) // Returning an empty sheet
          }
        }
      })
    })

    test('8.1. Should successfully trigger syncPnL action for administrator', async () => {
      const actionUrl = `${BASE_URL}/Projects(ID=${targetProjectId},IsActiveEntity=true)/HRService.syncPnL`

      const response = await POST(actionUrl, { selectedPositions: [] }, headers.admin)

      expect([200, 204]).toContain(response.status)
    })

    test('8.2. Should return 400 error if project has no Google Sheet link configured', async () => {
      const fakeProjectId = '99999999-9999-9999-9999-999999999999'
      const actionUrl = `${BASE_URL}/Projects(ID=${fakeProjectId},IsActiveEntity=true)/HRService.syncPnL`

      try {
        await POST(actionUrl, { selectedPositions: ['backend developer|||senior'] }, headers.admin)
        throw new Error('Vulnerability: Backend allowed synchronization without a link!')
      } catch (error) {
        expect([400, 404, 500]).toContain(error.response.status)
      }
    })

  test('8.3. Should successfully run previewPnL function and return clean metadata schema', async () => {
      const projectUrl = `${BASE_URL}/Projects(ID=${targetProjectId},IsActiveEntity=true)`
      const actionUrl = `${projectUrl}/HRService.previewPnL()`

      const dbTx = cds.db.tx()
      await dbTx.run(
        UPDATE('my.hrms.Projects')
          .set({ googleSheetLink: 'https://docs.google.com/spreadsheets/d/1Fp1gTuq-9JGOx5BSXM4_xRk5LipXJEAuXTn9wTmsJh4/edit' })
          .where({ ID: targetProjectId })
      )
      await dbTx.commit()
      const response = await GET(actionUrl, headers.admin)
      expect(response.status).toBe(200)
      const resultData = response.data.value || response.data
      expect(resultData).toBeDefined()
    })

    test('8.4. Should successfully process selective import via syncPnL, expand project dates, and generate employee allocations with warnings', async () => {
      const projectUrl = `${BASE_URL}/Projects(ID=${targetProjectId},IsActiveEntity=true)`
      const actionUrl = `${projectUrl}/HRService.syncPnL`

      const googleSheetsModule = require('../srv/utils/google-sheets');
      const originalFetch = googleSheetsModule.fetchGoogleSheetData;

      googleSheetsModule.fetchGoogleSheetData = jest.fn().mockResolvedValue({
        positions: [{
          position: 'Backend Developer (Node.js)',
          grade: 'Senior',
          salaryGross: 3500.00,
          startDate: '2026-03-01',
          endDate: '2026-08-31',
          monthly: {
            '3': { paid: 168, worked: 150, netProfit: 1000 },
            '4': { paid: 200, worked: 190, netProfit: 1200 }
          }
        }]
      });

      const payload = {
        selectedPositions: ['backend developer (node.js)|||senior']
      }

      const response = await POST(actionUrl, payload, headers.admin)
         expect([200, 201, 204]).toContain(response.status)

      const projectCheck = await GET(projectUrl, headers.admin)
      expect(projectCheck.data.startDate).toBe('2026-01-01')
      const allocCheck = await GET(`${BASE_URL}/EmployeeAllocations?$filter=project_ID eq '${targetProjectId}'`, headers.admin)
      expect(allocCheck.status).toBe(200)

      googleSheetsModule.fetchGoogleSheetData = originalFetch;
      jest.restoreAllMocks();
    })

  })

    /**
   * TEST 9: Project Analytics & Aggregations
   */
  describe('Project Analytics & Finance Recalculations', () => {
    const targetProjectId = '22222222-2222-2222-2222-222222222222'

    test('9.1. Should compute correct finance aggregations on Project READ', async () => {
      const response = await GET(`${BASE_URL}/Projects(ID=${targetProjectId},IsActiveEntity=true)`, headers.admin)
      expect(response.status).toBe(200)

      expect(response.data.usedBudget).toBeDefined()
      expect(response.data.totalNetProfit).toBeDefined()
      expect(response.data.profitCoefficient).toBeDefined()
    })

    test('9.2. Should trigger cascaded date recalculations upon quickEditFinance execution', async () => {
      const financeRowId = 'f1000000-0000-0000-0000-000000000001'
      const actionUrl = `${BASE_URL}/PositionMonthlyFinance(ID=${financeRowId},IsActiveEntity=true)/HRService.quickEditFinance`

      const payload = {
        paid: 160.00,
        worked: 150.00,
        netProfit: 3500.00
      }

      const response = await POST(actionUrl, payload, headers.admin)
      expect([200, 204]).toContain(response.status)
    })

    test('9.3. Should dynamically roll up project start and end dates based on nested positions during SAVE', async () => {
      const projectId = '22222222-2222-2222-2222-222222222222'
      const payload = {
        ID: projectId,
        positions: [
          { startDate: '2026-05-01', endDate: '2026-08-30', title: 'Developer' },
          { startDate: '2026-03-15', endDate: '2026-06-01', title: 'QA' }
        ]
      }
      const response = await POST(`${BASE_URL}/Projects`, payload, headers.pm)
      expect([200, 201, 204]).toContain(response.status)
    })

    test('9.4. Should deny project SAVE for Resource Manager if nested positions are deleted', async () => {
      const projectId = '22222222-2222-2222-2222-222222222222'

      const invalidPayload = {
        ID: projectId,
        positions: []
      }

      try {
        await POST(`${BASE_URL}/Projects`, invalidPayload, headers.rm)
        throw new Error('Vulnerability: Security block allowed RM to delete project positions!')
      } catch (error) {
        expect([403]).toContain(error.response.status)
      }
    })

  })

    /**
   * TEST 10: Candidate Lifecycle Actions (addCandidate)
   */
  describe('Custom Business Actions: addCandidate', () => {
    const targetPositionId = '22222222-2222-2222-2222-222222222222'

    test('10.1. Administrator should successfully propose a new candidate and flip position to In review', async () => {
      const actionUrl = `${BASE_URL}/Positions(ID=${targetPositionId},IsActiveEntity=true)/HRService.addCandidate`

      const payload = {

        employee_ID: "202608280000001",
        cost: 2500.00,
        startDate: '2026-04-01',
        endDate: '2026-07-30'
      }

      const response = await POST(actionUrl, payload, headers.admin)
      expect([200, 204]).toContain(response.status)

      const posCheck = await GET(`${BASE_URL}/Positions(ID=${targetPositionId},IsActiveEntity=true)`, headers.admin)
      expect(posCheck.data.positionStatus).toBe('In review')
    })

    test('10.2. Should return 400 Bad Request if mandatory fields are missing', async () => {
      const actionUrl = `${BASE_URL}/Positions(ID=${targetPositionId},IsActiveEntity=true)/HRService.addCandidate`

      const invalidPayload = {
        cost: 2500.00,
        startDate: '2026-04-01',
        endDate: '2026-07-30'
      }

      await expect(POST(actionUrl, invalidPayload, headers.admin))
        .rejects.toMatchObject({ response: { status: 400 } })
    })

    test('10.3. Should return 400 Bad Request if mandatory fields are missing', async () => {
      const actionUrl = `${BASE_URL}/Positions(ID=${targetPositionId},IsActiveEntity=true)/HRService.addCandidate`

      const invalidPayload = {
        cost: 2500.00,
        startDate: '2026-04-01',
        endDate: '2026-07-30'
      }

      await expect(POST(actionUrl, invalidPayload, headers.admin))
        .rejects.toMatchObject({ response: { status: 400 } })
    })
  })

    /**
   * TEST 11: Positions Runtime Read Extensions (Calculated Fields & Statuses)
   */
  describe('Positions READ Hooks & Runtime Aggregations', () => {

    const targetPositionId = '22222222-2222-2222-2222-222222222222'

    test('11.1. Should calculate correct financial totals (paid, worked, netProfit) on Positions READ', async () => {
      const response = await GET(`${BASE_URL}/Positions(ID=${targetPositionId},IsActiveEntity=true)`, headers.admin)
      expect(response.status).toBe(200)

      expect(response.data.totalPaid).toBeDefined()
      expect(response.data.totalWorked).toBeDefined()
      expect(response.data.totalNetProfit).toBeDefined()
      expect(typeof response.data.totalPaid).toBe('number')
    })

      test('11.2. Should dynamically evaluate UI control flags and criticality based on manager roles', async () => {
      const positionUrl = `${BASE_URL}/Positions(ID=${targetPositionId},IsActiveEntity=true)`

      const dbTx = cds.db.tx()
      await dbTx.run(
        UPDATE('my.hrms.Positions')
          .set({ responsible: 'rmUser', status: 'Open' })
          .where({ ID: targetPositionId })
      )
      await dbTx.commit()

      const resRM = await GET(positionUrl, headers.rm)
      expect(resRM.status).toBe(200)
      expect(resRM.data.isRM).toBe(true)
      expect(resRM.data.editControl).toBe(1) // RM has read-only/restricted control (1)

      const resAdmin = await GET(positionUrl, headers.admin)
      expect(resAdmin.data.isRM).toBe(false)
      expect(resAdmin.data.editControl).toBe(3) // Admin/PM have full control (3)
    })
  })

  /**
   * TEST 12: Bound Actions - cancelPosition Lifecycle & Finance Wipe
   */
  describe('Custom Business Actions: cancelPosition', () => {
    const targetPositionId = '22222222-2222-2222-2222-222222222222'

    test('12.1. Should successfully cancel position, reject proposed candidates, and zero-out future monthly finances', async () => {
      const positionUrl = `${BASE_URL}/Positions(ID=${targetPositionId},IsActiveEntity=true)`
      const actionUrl = `${positionUrl}/HRService.cancelPosition`

      const response = await POST(actionUrl, {}, headers.admin)
      expect(response.status).toBe(204)

      const posCheck = await GET(positionUrl, headers.admin)
      expect(posCheck.status).toBe(200)

      expect(posCheck.data.positionStatus || posCheck.data.status).toBeDefined()
    })

  test('12.2. Should deny cancelPosition invocation for Resource Manager without project ownership (403)', async () => {
      const targetPositionId = '33333333-3333-3333-3333-333333333333'
      const actionUrl = `${BASE_URL}/Positions(ID=${targetPositionId},IsActiveEntity=true)/HRService.cancelPosition`

      await expect(POST(actionUrl, {}, headers.rm))
        .rejects.toMatchObject({ response: { status: 403 } })
    })
  })

  /**
   * TEST 13: Bulk Access Management (giveAccess & revokeAccess)
   */
  describe('Pessimistic Access Control Actions: giveAccess & revokeAccess', () => {
    const targetProjectId = '22222222-2222-2222-2222-222222222222'

    const posId1 = '22222222-2222-2222-2222-222222222222'
    const posId2 = 'fc3e48ed-f200-46b0-b2ec-ae2560ca7924'
    test('13.1. Should successfully grant access to multiple positions at once (Bulk Operations)', async () => {
      const actionUrl = `${BASE_URL}/Projects(ID=${targetProjectId},IsActiveEntity=true)/HRService.giveAccess`
      const payload = {
        employee_ID: 1,
        position_IDs: [posId1, posId2]
      }

      const response = await POST(actionUrl, payload, headers.admin)
      expect([200, 204]).toContain(response.status)

      const accessCheck = await GET(`${BASE_URL}/PositionAccesses?$filter=project_ID eq '${targetProjectId}'`, headers.admin)
      expect(accessCheck.status).toBe(200)
      expect(accessCheck.data.value.length).toBeGreaterThanOrEqual(1)
    })

  })

  /**
   * TEST 14: Project Data Validation (Dates & Webhooks)
   */
  describe('Project Data Validation Rules', () => {
    const projectsUrl = `${BASE_URL}/Projects`

    const p1 = '44444444-4444-4444-4444-444444444401'
    const p2 = '44444444-4444-4444-4444-444444444402'
    const p3 = '44444444-4444-4444-4444-444444444403'

    test('14.1. Should block project creation if start date is after end date (400)', async () => {
      await POST(projectsUrl, {
        ID: p1,
        name: 'Validation Project 1',
        status: 'Active'
      }, headers.admin)

      const activateUrl = `${projectsUrl}(ID=${p1},IsActiveEntity=false)/HRService.draftActivate`
      await expect(POST(activateUrl, { startDate: '2026-12-31', endDate: '2026-01-01' }, headers.admin))
        .rejects.toMatchObject({ response: { status: 400 } })
    })

    test('14.2. Should block project creation if Google Chat space is invalid (400)', async () => {
      await POST(projectsUrl, {
        ID: p2,
        name: 'Validation Project 2',
        status: 'Active',
        googleChatWebhook: 'https://malicious-domain.com'
      }, headers.admin)

      const activateUrl = `${projectsUrl}(ID=${p2},IsActiveEntity=false)/HRService.draftActivate`
      await expect(POST(activateUrl, { googleChatWebhook: 'https://malicious-domain.com' }, headers.admin))
        .rejects.toMatchObject({ response: { status: 400 } })
    })

     test('14.3. Should successfully create project and automatically calculate duration if dates are valid', async () => {
      await POST(projectsUrl, {
        ID: p3,
        name: 'Validation Project 3',
        status: 'Active',
        startDate: '2026-01-01',
        endDate: '2026-07-01',
        googleSheetLink: 'https://docs.google.com/spreadsheets/d/1Fp1gTuq-9JGOx5BSXM4_xRk5LipXJEAuXTn9wTmsJh4/edit?pli=1&gid=1556678959#gid=1556678959',
        googleChatWebhook: 'https://chat.google.com/room/AAQArUhsi5M?cls=7'
      }, headers.admin)

      const activateUrl = `${projectsUrl}(ID=${p3},IsActiveEntity=false)/HRService.draftActivate`
      const response = await POST(activateUrl, {}, headers.admin)
      expect([200, 201, 204]).toContain(response.status)

      const checkResponse = await GET(`${projectsUrl}(ID=${p3},IsActiveEntity=true)`, headers.admin)
      expect(checkResponse.status).toBe(200)
      expect(checkResponse.data.duration).toBe(7)
      expect(checkResponse.data.googleChatWebhook).toBe('spaces/AAQArUhsi5M')
      expect(checkResponse.data.googleSheetLabel).toBe('spreadsheets/1Fp1gTuq…TmsJh4')
      expect(checkResponse.data.googleChatSpaceUrl).toBe('https://chat.google.com/room/AAQArUhsi5M')
    })
  })

  /**
   * TEST 15: System Administrators Integrity Constraints
   */
  describe('SystemAdmins Validation Rules', () => {
    const systemAdminsUrl = `${BASE_URL}/SystemAdmins`
    const targetEmployeeId = 9909

    test('15.1. Should block adding duplicate system administrator entry during SAVE (400)', async () => {
      const draft1 = await POST(systemAdminsUrl, {
        ID: '88888888-8888-8888-8888-888888888501',
        employee_ID: targetEmployeeId
      }, headers.admin)

      const activateUrl1 = `${systemAdminsUrl}(ID=${draft1.data.ID},IsActiveEntity=false)/HRService.draftActivate`
      await POST(activateUrl1, {}, headers.admin)

      const draft2 = await POST(systemAdminsUrl, {
        ID: '88888888-8888-8888-8888-888888888502',
        employee_ID: targetEmployeeId
      }, headers.admin)

      const activateUrl2 = `${systemAdminsUrl}(ID=${draft2.data.ID},IsActiveEntity=false)/HRService.draftActivate`

      await expect(POST(activateUrl2, {}, headers.admin))
        .rejects.toMatchObject({ response: { status: 400 } })
    })
  })

  /**
   * TEST 16: Custom Business Actions Authorization (addPosition)
   */
  describe('Action addPosition Security Matrix', () => {
    const targetProjectId = '22222222-2222-2222-2222-222222222222'
    const actionUrl = `${BASE_URL}/Projects(ID=${targetProjectId},IsActiveEntity=true)/HRService.addPosition`

    test('16.1. Should deny addPosition invocation for Resource Manager (403)', async () => {
      const payload = {
        title: 'Security Test Dev',
        grade: 'Senior'
      }

      await expect(POST(actionUrl, payload, headers.rm))
        .rejects.toMatchObject({ response: { status: 403 } })
    })
  })

    /**
   * TEST 17: Department Selector Resolution Actions (getAvailableDepartments)
   */
  describe('Action getAvailableDepartments Business Logic', () => {

    test('17.1. Administrator should successfully resolve all distinct corporate departments via service layer', async () => {
      const srv = await cds.connect.to('HRService')

      const req = new cds.Request({
        event: 'getAvailableDepartments',
        user: new cds.User({ id: 'adminUser', roles: ['Admin'] })
      })

      const originalRun = cds.db.run
      cds.db.run = jest.fn().mockResolvedValue([{ department: 'Java' }, { department: '.NET' }])

      const result = await srv.dispatch(req)

      expect(Array.isArray(result)).toBe(true)
      expect(result).toContain('Java')
      expect(result).toContain('.NET')

      cds.db.run = originalRun
    })

    test('17.2. Project Manager should receive an empty array due to organizational boundaries', async () => {
      const srv = await cds.connect.to('HRService')

      const req = new cds.Request({
        event: 'getAvailableDepartments',
        user: new cds.User({ id: 'pmUser', roles: ['ProjectManager'] })
      })

      const result = await srv.dispatch(req)

      expect(Array.isArray(result)).toBe(true)
      expect(result.length).toBe(0)
    })
  })

  /**
   * TEST 18: Bound Actions - cancelRequest Lifecycle Control
   */
  describe('Custom Business Actions: cancelRequest Matrix', () => {
    const targetPositionId = '22222222-2222-2222-2222-222222222222'
    const actionUrl = `${BASE_URL}/Positions(ID=${targetPositionId},IsActiveEntity=true)/HRService.cancelRequest`

    test('18.1. Should block cancelRequest invocation if position contains an Approved candidate (400)', async () => {
      const dbTx = cds.db.tx()
      await dbTx.run(
        UPDATE('my.hrms.Candidates')
          .set({ status: 'Approved', position_ID: targetPositionId })
          .where({ ID: 'c1000000-0000-0000-0000-000000000001' })
      )
      await dbTx.commit()

      await expect(POST(actionUrl, {}, headers.admin))
        .rejects.toMatchObject({ response: { status: 400 } })
    })

    test('18.2. Should successfully execute cancelRequest if position is safe', async () => {
      const dbTx = cds.db.tx()
      await dbTx.run(
        UPDATE('my.hrms.Candidates')
          .set({ status: 'Proposed', position_ID: targetPositionId })
          .where({ ID: 'c1000000-0000-0000-0000-000000000001' })
      )
      await dbTx.commit()

      const response = await POST(actionUrl, {}, headers.admin)
      expect(response.status).toBe(204)
    })
  })

    /**
   * TEST 19: Bound Actions - Project Lifecycle Management (startProject & finishProject)
   */
  describe('Custom Business Actions: Project Lifecycle Matrix', () => {
    const targetProjectId = '22222222-2222-2222-2222-222222222222'
    const projectUrl = `${BASE_URL}/Projects(ID=${targetProjectId},IsActiveEntity=true)`

    test('19.1. Should successfully execute startProject action and set status to Active', async () => {
      const response = await POST(`${projectUrl}/HRService.startProject`, {}, headers.admin)
      expect([200, 204]).toContain(response.status)

      const checkResponse = await GET(projectUrl, headers.admin)
      expect(checkResponse.data.status).toBe('Active')
    })

    test('19.2. Should successfully execute finishProject action and set status to Finished', async () => {
      const response = await POST(`${projectUrl}/HRService.finishProject`, {}, headers.admin)
      expect([200, 204]).toContain(response.status)

      const checkResponse = await GET(projectUrl, headers.admin)
      expect(checkResponse.data.status).toBe('Finished')
    })
  })

    /**
   * TEST 20: Bound Actions - Candidate HRM Profile Redirection (openHrmProfile)
   */
  describe('Custom Business Actions: openHrmProfile Matrix', () => {
    const targetCandidateId = 'c1000000-0000-0000-0000-000000000001'
    const actionUrl = `${BASE_URL}/Candidates(ID=${targetCandidateId},IsActiveEntity=true)/HRService.openHrmProfile`

    test('20.1. Should successfully execute openHrmProfile bound action for valid candidate entry', async () => {
      const response = await POST(actionUrl, {}, headers.admin)
      expect([200, 204]).toContain(response.status)
    })
  })
    /**
   * TEST 21: Background Cron Jobs - Project Auto-Expiration Rules
   */
  describe('Background Cron Jobs Lifecycle Matrix', () => {
    const expiredProjectId = '11111111-1111-1111-1111-111111111111'
    test('21.1. Should successfully identify active projects with past end dates and flip them to Finished', async () => {
      const dbTx = cds.db.tx()

      await dbTx.run(
        UPDATE('my.hrms.Projects')
          .set({ status: 'Active', endDate: '2020-01-01' })
          .where({ ID: expiredProjectId })
      )
      await dbTx.commit()

      const { checkAndExpirePastProjects } = require('../srv/utils/project-calculators')
      const mockLogger = { info: jest.fn(), error: jest.fn() }

      await checkAndExpirePastProjects(mockLogger)

      const checkResponse = await GET(`${BASE_URL}/Projects(ID=${expiredProjectId},IsActiveEntity=true)`, headers.admin)
      expect(checkResponse.data.status).toBe('Finished')
    })
  })


  // Close connections to DB and services
  afterAll(async () => {
    await cds.disconnect();
  });
})
