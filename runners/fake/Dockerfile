FROM python:3.12-slim
RUN apt-get update \
  && apt-get install -y --no-install-recommends ffmpeg \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /runner
COPY runners/fake/fake_runner.py .
ENV FAKE_RUNNER_PORT=3731
EXPOSE 3731
CMD ["python3", "fake_runner.py"]
