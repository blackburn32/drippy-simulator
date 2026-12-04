export const brushMap = `
float combTooth(vec2 offset, vec2 motion, float radius) {
  vec2 axis = normalize(motion + vec2(0.000001, 0));
  float across = dot(offset, vec2(-axis.y, axis.x)) / radius;
  return pow(0.5 + 0.5 * cos(across * 15.70796325), 3.0);
}

vec2 brushSource(int tool, vec2 offset, vec2 motion, float radius, float strength, float weight) {
  if (tool == 6) return offset - motion * strength * 1.6 * weight;
  if (tool == 7) {
    float angle = strength * weight * weight;
    float c = cos(angle), s = sin(angle);
    return vec2(c * offset.x - s * offset.y, s * offset.x + c * offset.y);
  }
  if (tool == 8) return offset - motion * strength * weight * combTooth(offset, motion, radius) * 2.6;
  return offset;
}
`;
