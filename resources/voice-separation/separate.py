"""Write the estimated game/background audio for a single clip."""

import sys

from audio_separator.separator import Separator


def main():
    source, output_dir, model_dir = sys.argv[1:]
    separator = Separator(
        output_dir=output_dir,
        output_format="WAV",
        output_single_stem="Instrumental",
        model_file_dir=model_dir,
        use_soundfile=True,
    )
    separator.load_model(model_filename="UVR-MDX-NET-Inst_1.onnx")
    separator.separate(source, custom_output_names={"Instrumental": "background"})


if __name__ == "__main__":
    main()
