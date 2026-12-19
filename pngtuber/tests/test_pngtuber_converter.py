"""Offline format/packaging checks. Run with a Python environment containing Pillow."""
import importlib.util
import base64
import json
import io
import math
from pathlib import Path
import sys
import tempfile
import unittest

try:
    import PIL  # noqa: F401
    from PIL import Image
except ImportError:
    raise unittest.SkipTest("PNGTuber conversion tests require Pillow; see doc/AVATARS.md")

TESTS_DIR = Path(__file__).resolve().parent
CONVERTER_DIR = TESTS_DIR.parent
FIXTURES = TESTS_DIR / "fixtures"
sys.path.insert(0, str(CONVERTER_DIR))
spec = importlib.util.spec_from_file_location("pngtuber_convert", CONVERTER_DIR / "convert.py")
converter = importlib.util.module_from_spec(spec)
spec.loader.exec_module(converter)


class LayeredConversionTests(unittest.TestCase):
    def test_native_hierarchy_and_appendage_geometry_are_preserved(self):
        from importers.pngtube_remix import _prepare_layers, _bounds_for_layers, _export_nodes
        pixels = io.BytesIO()
        Image.new('RGBA', (20, 8), (255, 0, 0, 255)).save(pixels, format='PNG')
        data = {'sprites_array': [
            {'sprite_id': 1, 'sprite_type': 'Sprite2D', 'states': [
                {'folder': True, 'position': [100, 80], 'offset': [0, 0], 'scale': [1, 1]}]},
            {'sprite_id': 2, 'parent_id': 1, 'sprite_type': 'WiggleApp', 'img': pixels.getvalue(),
             'states': [{'position': [0, 0], 'offset': [10, 20], 'rotation': math.pi/2,
                         'scale': [1, 1], 'width': 10, 'segm_length': 8, 'wiggle_segm': 5}]},
        ]}
        layers = _prepare_layers(data)
        self.assertEqual(len(layers), 1)
        self.assertEqual(layers[0]['image'].size, (20, 8))
        self.assertEqual(layers[0]['states'][0]['segm_length'], 8)
        # The rotated strip spans x=75..85, y=90..130, not a centred image rectangle.
        x,y,w,h = _bounds_for_layers(layers)
        self.assertAlmostEqual(x, 75, delta=1)
        self.assertAlmostEqual(y, 90, delta=1)
        self.assertAlmostEqual(w, 10, delta=1)
        self.assertAlmostEqual(h, 40, delta=1)
        nodes = _export_nodes(data['sprites_array'], layers)
        self.assertEqual(nodes[0]['states'][0]['position'], [100, 80])
        self.assertEqual(nodes[1]['parent_id'], 1)
        self.assertEqual(nodes[1]['layer_index'], 0)

    def test_source_scale_and_flip_do_not_resample_or_mirror_texture_pixels(self):
        from importers.pngtube_remix import _prepare_layers
        pixels = io.BytesIO()
        original = Image.new('RGBA', (20, 8), (0, 0, 0, 0))
        original.putpixel((0, 0), (255, 0, 0, 255))
        original.save(pixels, format='PNG')
        layers = _prepare_layers({'sprites_array': [
            {'sprite_id': 1, 'img': pixels.getvalue(), 'states': [
                {'scale': [2, 3], 'flip_sprite_h': True, 'position': [0, 0]}]},
        ]})
        self.assertEqual(layers[0]['image'].size, (20, 8))
        self.assertEqual(layers[0]['image'].getpixel((0, 0)), (255, 0, 0, 255))
        self.assertEqual(layers[0]['state']['scale'], [2, 3])

    def test_plus_external_image_is_read_from_input_folder(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            source = root / 'input'
            (source / 'art').mkdir(parents=True)
            layer = json.loads((FIXTURES / 'layered-demo.save').read_text())['0']
            (source / 'art/body.png').write_bytes(base64.b64decode(layer.pop('imageData')))
            layer['path'] = 'art/body.png'
            model = source / 'external.save'
            model.write_text(json.dumps({'0': layer}))
            result = converter.convert(model, root / 'output')
            self.assertEqual(result['layers'], 1)
            self.assertEqual(result['unique_images'], 1)

    def test_raw_remix_preserves_layers_states_and_motion(self):
        with tempfile.TemporaryDirectory() as tmp:
            output = Path(tmp) / "model"
            report = converter.convert(FIXTURES / "layered-demo.pngRemix", output)
            model = json.loads((output / "model.json").read_text())
            metadata = json.loads((output / model["pngtuber"]["layered_metadata"]).read_text())
            self.assertEqual(report["layers"], 7)
            self.assertLess(report["bytes"], 40_000)
            self.assertEqual(metadata["emotion_mappings"]["happy"]["state_index"], 1)
            self.assertTrue(any(layer["state"].get("xAmp") for layer in metadata["layers"]))
            cheeks = next(layer for layer in metadata["layers"] if layer["name"] == "cheeks")
            self.assertFalse(cheeks["states"][0]["visible"])
            self.assertTrue(cheeks["states"][1]["visible"])
            self.assertTrue(all((output / layer["image"]).exists() for layer in metadata["layers"]))
            self.assertFalse((output / "idle.png").exists())
            self.assertFalse((output / "source.pngRemix").exists())
            self.assertFalse(metadata["runtime_features"]["mesh_deformation"])

    def test_plus_and_duplicate_images(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            source = root / "duplicate.save"
            data = json.loads((FIXTURES / "layered-demo.save").read_text())
            data["7"] = {**data["0"], "identification": "duplicate"}
            source.write_text(json.dumps(data))
            report = converter.convert(source, root / "output")
            self.assertEqual(report["source_format"], "pngtuber_plus_save")
            self.assertEqual(report["layers"], 8)
            self.assertEqual(report["unique_images"], 7)
            model = json.loads((root / "output/model.json").read_text())
            metadata = json.loads((root / "output" / model["pngtuber"]["layered_metadata"]).read_text())
            body = next(layer for layer in metadata["layers"] if layer["identification"] == "body")
            head = next(layer for layer in metadata["layers"] if layer["identification"] == "head")
            self.assertEqual(body["local_position"], [150.0, 235.0])
            self.assertGreater(body["y"], head["y"])
            self.assertNotIn("happy", metadata["emotion_mappings"])

    def test_existing_output_is_preserved(self):
        with tempfile.TemporaryDirectory() as tmp:
            output = Path(tmp)
            sentinel = output / "keep.txt"
            sentinel.write_text("keep")
            with self.assertRaisesRegex(ValueError, "empty"):
                converter.convert(FIXTURES / "layered-demo.pngRemix", output)
            self.assertEqual(sentinel.read_text(), "keep")

    def test_invalid_format_creates_no_output(self):
        with tempfile.TemporaryDirectory() as tmp:
            source = Path(tmp) / "broken.pngRemix"
            source.write_bytes(b"not a Godot Variant")
            with self.assertRaises(ValueError):
                converter.convert(source, Path(tmp) / "output")
            self.assertFalse((Path(tmp) / "output").exists())


if __name__ == "__main__":
    unittest.main()
