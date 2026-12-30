import os
import runpy
from pathlib import Path

os.environ.update(ATIRA_VOICE_ACCOUNT='fixture', ATIRA_VOICE_ORG='1',
    ATIRA_VOICE_CONFIG='2', ATIRA_VOICE_WORKFLOW='3',
    ATIRA_VOICE_TESTER='15550000000', ATIRA_VOICE_KEY='aa' * 32)
verify = runpy.run_path('api/services/telephony/providers/whatsapp/bridge.py')['open_envelope']
assert verify(Path('sample.envelope').read_bytes())['call']['id'] == 'synthetic'
print('PASS Node to Python call handoff')
