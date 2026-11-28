import { useState } from 'react'
import { analysisModes } from '../finance/config.js'
import { NORMALIZATIONS, brownianEligibility, defaultNormalization, isBrownian } from '../excursions/normalize.js'

// Normalization choice for a metric; Brownian options only appear where they are justified
export function useNormalization(metric, config) {
  const [choice, setChoice] = useState(null)
  const { drawdown } = analysisModes(config)
  const eligibility = brownianEligibility(metric, drawdown)
  const options = Object.fromEntries(Object.entries(NORMALIZATIONS).filter(([k]) => eligibility.eligible || !isBrownian(k)))
  const value = options[choice] ? choice : defaultNormalization(metric, drawdown)
  return { value, setChoice, options, eligibility, brownian: isBrownian(value) }
}
