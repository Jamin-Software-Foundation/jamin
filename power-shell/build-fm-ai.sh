python3 - << 'EOF'
import struct

data = open('brains/fm-ai-h192.fmai', 'rb').read()
magic, ver, hdr, H, nin, nout, nstream, spec_id = struct.unpack_from('<4sHHHHHHH', data, 0)
assert magic == b'FMAI' and H == 192, f"Unexpected header: {magic}, H={H}"

# Exact sizes matching engine/fmai_spec.h & engine/fmai.c
EMB, TAP, E_POS, E_BAR, NSTYLE, E_STYLE, TAB = 4117, 1638, 8, 4, 13, 8, 17410
sizes8 = [
    ('main_emb', EMB),
    ('main_e_tap', TAP),
    ('main_e_pos', 16 * E_POS),
    ('main_e_bar', 8 * E_BAR),
    ('main_e_style', NSTYLE * E_STYLE),
    ('main_w_x', 3 * H * nin),
    ('main_w_h', 3 * H * H),
    ('main_w_o', nout * H),
    ('main_tab', TAB),
]
sizes16 = [
    ('main_b_g', 3 * H),
    ('main_b_n', H),
    ('main_b_o', nout),
]

off = hdr
out = ['#include "fmai.h"\n']
for name, count in sizes8:
    vals = struct.unpack_from(f'<{count}b', data, off)
    off += count
    out.append(f'static const int8_t {name}[{count}] = {{\n  ' + ','.join(map(str, vals)) + '\n};\n')

off += (off - hdr) & 1
for name, count in sizes16:
    vals = struct.unpack_from(f'<{count}h', data, off)
    off += 2 * count
    out.append(f'static const int16_t {name}[{count}] = {{\n  ' + ','.join(map(str, vals)) + '\n};\n')

n8 = sum(c for _, c in sizes8)
n16 = sum(c for _, c in sizes16)
out.append(f'''const fmai_model_t fmai_brain_main = {{
  "h192", {H}, {n8 + n16}UL, {n8 + 2 * n16}UL,
  main_emb, main_e_tap, main_e_pos, main_e_bar, main_e_style, main_w_x, main_w_h, main_w_o, main_tab, main_b_g, main_b_n, main_b_o
}};\n''')

open('engine/fmai_brain_h192.c', 'w').write(''.join(out))
print(f"Wrote engine/fmai_brain_h192.c (H={H}, bytes={n8 + 2 * n16})")
EOF

clang --target=wasm32 -std=c99 -O2 -nostdlib -ffreestanding -fno-builtin \
  -Iengine -DFMAI_MAX_HIDDEN=320 \
  -Wl,--no-entry -Wl,--allow-undefined -Wl,--strip-all \
  -o demo/fmai.wasm \
  demo/src/wasm_glue.c fm1/fmai_band.c engine/fmai.c engine/fmai_brain_h192.c

ls -lh demo/fmai.wasm
