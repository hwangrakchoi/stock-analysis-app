import { memo } from 'react'
import { DEFAULT_CONFIG, LEGACY_CONFIG, WINDOW_LIMITS } from '../finance/config.js'
import { NumberField, Select } from './Controls.jsx'

const METHODS = { none: 'None', sma: 'SMA', ema: 'EMA', wma: 'WMA (linear)' }
const AVERAGES = { sma: 'SMA', ema: 'EMA', wma: 'WMA (linear)' }

export const ConfigPanel = memo(function ConfigPanel({ config, setConfig, basis, setBasis, bases, adjustmentNote }) {
  const set = (key) => (value) => setConfig({ ...config, [key]: value })
  const windowField = (key, label, disabled) => disabled ? null : (
    <NumberField label={label} value={config[key]} min={WINDOW_LIMITS[key][0]} max={WINDOW_LIMITS[key][1]} onCommit={set(key)} />
  )
  return (
    <details className="config">
      <summary>Analysis settings</summary>
      <div className="fieldsets">
        <fieldset>
          <legend>Price and returns</legend>
          <Select label="Price basis" value={basis} options={bases} onChange={setBasis} />
          <Select label="Return" value={config.returnType} options={{ log: 'Logarithmic', simple: 'Simple %' }} onChange={set('returnType')} />
          <Select label="Missing sessions" value={config.gapPolicy} options={{ break: 'Break calculations', bridge: 'Treat as adjacent' }} onChange={set('gapPolicy')} />
          <p className="hint">{basis === 'adjusted'
            ? `Adjusted prices include distributions in returns and are not prices anyone could trade at. Convention: ${adjustmentNote}.`
            : 'Quoted closing prices. Returns exclude distributions and fall on ex-dividend dates.'}</p>
        </fieldset>
        <fieldset>
          <legend>Growth and acceleration</legend>
          <Select label="Growth smoothing" value={config.growthMethod} options={METHODS} onChange={set('growthMethod')} />
          {windowField('growthWindow', 'Window', config.growthMethod === 'none')}
          <Select label="Acceleration smoothing" value={config.accelMethod} options={METHODS} onChange={set('accelMethod')} />
          {windowField('accelWindow', 'Window', config.accelMethod === 'none')}
        </fieldset>
        <fieldset>
          <legend>Moving average and drawdown</legend>
          <Select label="Average" value={config.maMethod} options={AVERAGES} onChange={set('maMethod')} />
          {windowField('maWindow', 'Window')}
          <Select label="Drawdown from" value={config.drawdownMode} options={{ historical: 'Historical maximum', trailing: 'Trailing maximum', selected: 'Visible range (display only)' }} onChange={set('drawdownMode')} />
          {windowField('drawdownWindow', 'Window', config.drawdownMode !== 'trailing')}
        </fieldset>
        <fieldset>
          <legend>Volatility</legend>
          {windowField('volWindow', 'Window')}
          <Select label="Reference" value={config.volReference} options={{ expanding: 'Expanding (causal)', trailing: 'Trailing (causal)', retrospective: 'Visible range (retrospective)' }} onChange={set('volReference')} />
          {windowField('volReferenceWindow', config.volReference === 'trailing' ? 'Reference window' : 'Minimum history')}
        </fieldset>
      </div>
      <div className="actions">
        <button type="button" onClick={() => setConfig(DEFAULT_CONFIG)}>Reset to defaults</button>
        <button type="button" onClick={() => setConfig(LEGACY_CONFIG)}>Original dashboard definitions</button>
      </div>
      <p className="hint">All windows count trading sessions and look only backwards. The date range above changes what is shown, never how an indicator is computed, except in the two modes marked “visible range”.</p>
    </details>
  )
})
