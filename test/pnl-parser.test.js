const { parsePnLData } = require('../srv/pnl-parser');

describe('PnL Data Parser Unit Tests', () => {
  const mockYear = 2026
  let mockValues, mockFormulas

  beforeEach(() => {
    mockValues = Array(100).fill(null).map(() => Array(50).fill(''))
    mockFormulas = Array(100).fill(null).map(() => Array(50).fill(''))

    // Setup standard monthly norm hours inside Row 13 (index 12)
    // Month data metrics columns inside the sheet layout start from column index 4 (E)
    for (let col = 4; col < 4 + 12; col++) {
      mockValues[12][col] = 168
    }
  })

  test('Should return empty positions array if sheet contains no roles data', () => {
    const result = parsePnLData(mockValues, mockFormulas, mockYear)
    expect(result.positions).toEqual([])
    expect(result.projectDates.startDate).toBeNull()
  })

   test('Should successfully parse active role block, map dates and extract maximum gross salary from formula', () => {
    const rowOffset = 24 // Layout row 25 corresponds to index 24

    mockValues[rowOffset][0] = 'Middle'          // Grade field inside Column A (index 0)
    mockValues[rowOffset][1] = 'Java Developer'  // Position field inside Column B (index 1)

    mockValues[rowOffset + 3][5] = 168 // Paid March
    mockValues[rowOffset + 3][6] = 168 // Paid April

    mockValues[rowOffset + 4][5] = 150 // Worked March
    mockValues[rowOffset + 4][6] = 160 // Worked April

    mockFormulas[rowOffset + 8][5] = '=168 * 25.5'

    const result = parsePnLData(mockValues, mockFormulas, mockYear)

    expect(result.positions.length).toBe(1)

    const javaPos = result.positions[0]
    expect(javaPos.position).toBe('Java Developer')
    expect(javaPos.grade).toBe('Middle')
    expect(javaPos.department).toBe('Java')
    expect(javaPos.responsibleRM).toBe('marina.gritskova@innowise.com')
    expect(javaPos.salaryGross).toBe(25.5)

    expect(javaPos.startDate).toBe('2026-03-01')
    expect(javaPos.endDate).toBe('2026-04-30')
  })

})
