import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Autocomplete,
  Box,
  Button,
  Chip,
  CircularProgress,
  FormControlLabel,
  Paper,
  Stack,
  Switch,
  TextField,
  Typography,
} from '@mui/material';
import { getAssistantSubsidy, saveAssistantSubsidy } from '../../lib/adminSubsidyApi';
import { useLanguageRefresh } from '../../contexts/RegionContext';
import { tr, adminIsZh } from '../../lib/adminLang';
import { freeModelExpiry, freeModelPriceText } from '../../lib/freeModelPrices';

function toLocalInput(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function fromLocalInput(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

export default function SharedAssistantSubsidy() {
  useLanguageRefresh();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [enabled, setEnabled] = useState(false);
  const [expiresAt, setExpiresAt] = useState('');
  const [selected, setSelected] = useState([]);
  const [available, setAvailable] = useState([]);
  const [settings, setSettings] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const data = await getAssistantSubsidy();
      const routes = data.availableRoutes || [];
      setAvailable(routes);
      setSettings(data.settings || null);
      setEnabled(Boolean(data.settings?.enabled));
      setExpiresAt(toLocalInput(data.settings?.expires_at));
      const selectedValues = (data.settings?.allowed_routes || []).map((route) => ({
        value: `${route.provider}::${route.model}`,
        provider: route.provider,
        model: route.model,
        label: routes.find((item) => item.provider === route.provider && item.model === route.model)?.label
          || `${route.provider} / ${route.model}`,
      }));
      setSelected(selectedValues);
    } catch (err) {
      setError(err.message || 'Failed to load free-model settings.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const selectedValues = useMemo(() => selected.map((route) => route.value), [selected]);

  const save = async () => {
    setSaving(true);
    setError('');
    setMessage('');
    try {
      const data = await saveAssistantSubsidy({
        enabled,
        expires_at: fromLocalInput(expiresAt),
        allowed_routes: selected.map((route) => ({ provider: route.provider, model: route.model })),
      });
      setSettings(data.settings || null);
      setEnabled(Boolean(data.settings?.enabled));
      setExpiresAt(toLocalInput(data.settings?.expires_at));
      setMessage(data.settings?.active
        ? 'Free Assistant models are on. Other users can pick them without saving an API key.'
        : 'Free Assistant models are off.');
    } catch (err) {
      setError(err.message || 'Failed to save free-model settings.');
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <Box sx={{ display: 'flex', justifyContent: 'center', py: 6 }}>
        <CircularProgress />
      </Box>
    );
  }

  return (
    <Paper sx={{ p: { xs: 2, sm: 3 } }}>
      <Stack spacing={2.5} maxWidth={720}>
        <Box>
          <Typography variant="h6">{tr("免费 Assistant 模型", "Free Assistant models")}</Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
            {tr("用你自己已经保存在 Integrations 里的 API key，临时开放给其他用户的 AI Assistant。 Silicon Samples 不能用这些免费模型。", "Uses API keys you already saved in Integrations to open models to other users' AI Assistant for a while. Silicon Samples cannot use these free models.")}
          </Typography>
        </Box>

        {error ? <Alert severity="error">{error}</Alert> : null}
        {message ? <Alert severity="success">{message}</Alert> : null}
        {settings?.active ? (
          <Alert severity="info">
            {tr("当前已开放 ", "Open now: ")}{settings.allowed_routes?.length || 0}{tr(" 个模型", " models")}
            {settings.expires_at ? tr(`，截止 ${new Date(settings.expires_at).toLocaleString()}`, `, until ${new Date(settings.expires_at).toLocaleString()}`) : tr('，直到你关掉', ", until you turn it off")}{tr("。", ".")}
          </Alert>
        ) : null}

        {(() => {
          const ending = freeModelExpiry(settings);
          if (!ending) return null;
          return (
            <Alert severity={ending.state === 'expired' ? 'error' : 'warning'}>
              {ending.state === 'expired'
                ? tr('免费模型已经过了自动关闭时间，没有自己 key 的用户现在用不了 AI。把下面的时间往后改，再保存。', 'The free models passed their turn-off time: users without their own key cannot use the AI now. Move the time below later and save.')
                : tr(`免费模型还有 ${ending.daysLeft} 天自动关闭。要继续开放，把下面的时间往后改，再保存。`, `The free models turn off in ${ending.daysLeft} days. To keep them open, move the time below later and save.`)}
            </Alert>
          );
        })()}

        {!available.length ? (
          <Alert severity="warning">
            {tr("先到 Integrations 保存至少一个 provider 的 API key，才能把它设成免费模型。", "Save an API key for at least one provider in Integrations first, then you can make it a free model.")}
          </Alert>
        ) : null}

        <FormControlLabel
          control={<Switch checked={enabled} onChange={(event) => setEnabled(event.target.checked)} />}
          label={tr("开放免费 Assistant 模型", "Open free Assistant models")}
        />

        <Autocomplete
          multiple
          options={available}
          value={selected}
          onChange={(_, value) => setSelected(value)}
          disableCloseOnSelect
          getOptionLabel={(option) => option.label}
          isOptionEqualToValue={(option, value) => option.value === value.value}
          renderTags={(value, getTagProps) => value.map((option, index) => (
            <Chip {...getTagProps({ index })} key={option.value} label={option.label} size="small" />
          ))}
          renderInput={(params) => (
            <TextField
              {...params}
              label={tr("可免费使用的模型", "Free models")}
              placeholder={available.length ? tr('选择 provider 和模型', "Choose provider and model") : tr('还没有可用的 key', "No usable key yet")}
              helperText={tr("可多选。保存后，普通用户即使没填 API 也能在 Assistant 里看到这些模型。", "You can pick several. After saving, ordinary users see these models in the Assistant even without their own API key.")}
            />
          )}
        />

        {selected.length ? (
          <Box>
            <Typography variant="body2" fontWeight={600}>{tr('模型价格', 'Model prices')}</Typography>
            {selected.map((route) => (
              <Typography key={route.value} variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                {route.label}：{freeModelPriceText(route.provider, route.model, adminIsZh())}
              </Typography>
            ))}
          </Box>
        ) : null}

        <TextField
          label={tr("自动关闭时间（可选）", "Turn off automatically at (optional)")}
          type="datetime-local"
          value={expiresAt}
          onChange={(event) => setExpiresAt(event.target.value)}
          InputLabelProps={{ shrink: true }}
          helperText={tr("留空表示一直开到你手动关掉。", "Leave empty to keep it open until you turn it off.")}
        />

        <Alert severity="warning">
          {tr("调用会打到你的账号额度。不要把 key 发给用户；他们只能在 Assistant 里选模型，看不到 key。", "Calls are billed to your account. Never send the key to users; they can only choose the model in the Assistant and never see the key.")}
        </Alert>

        <Stack direction="row" spacing={1}>
          <Button variant="contained" onClick={save} disabled={saving || (enabled && !selectedValues.length)}>
            {saving ? tr('保存中…', "Saving…") : tr('保存', "Save")}
          </Button>
          <Button onClick={load} disabled={saving}>{tr("刷新", "Refresh")}</Button>
        </Stack>
      </Stack>
    </Paper>
  );
}
