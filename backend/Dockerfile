FROM python:3.12-slim
WORKDIR /srv/cfa
COPY backend/requirements.txt ./backend/requirements.txt
RUN pip install --no-cache-dir -r backend/requirements.txt \
    && useradd --create-home --uid 10001 cfa
COPY backend/*.py ./backend/
RUN mkdir -p /srv/cfa/uploads && chown -R cfa:cfa /srv/cfa
USER cfa
ENV CFA_DATA_DIR=/srv/cfa/uploads
ENV PORT=8000
EXPOSE 8000
CMD ["python", "-m", "backend.server", "--host", "0.0.0.0"]
